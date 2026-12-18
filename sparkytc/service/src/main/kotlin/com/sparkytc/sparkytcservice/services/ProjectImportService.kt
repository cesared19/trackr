package com.sparkytc.sparkytcservice.services

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.module.kotlin.jacksonObjectMapper
import com.sparkytc.sparkytcservice.auth.CurrentUser
import com.sparkytc.sparkytcservice.repositories.WorkspaceProjectRepository
import org.slf4j.LoggerFactory
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.stereotype.Service
import org.springframework.transaction.support.TransactionTemplate
import java.net.Inet4Address
import java.net.InetAddress
import java.net.ProxySelector
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.sql.Timestamp
import java.time.Duration
import java.time.Instant
import java.util.Date
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/** Someone's sign-in to another SparkyTC server, kept in memory for half an hour and never stored. */
private class Remote(val api: String, val token: String, val ownerID: Long, val admin: Boolean, val expires: Long)

data class ImportConnectDTO(val url: String = "", val username: String = "", val password: String = "")

data class ImportRemoteProjectDTO(val projectID: String, val title: String, val projectShortCode: String)

data class ImportConnectionDTO(val connection: String, val server: String, val projects: List<ImportRemoteProjectDTO>)

data class ImportStartDTO(val connection: String = "", val remoteProjectShortCode: String = "")

data class ImportJobDTO(
    val state: String,
    val source: String,
    val step: String?,
    val counts: Map<String, Int>,
    val problems: List<String>,
    val startedAt: Date,
    val finishedAt: Date?,
)

private class ImportJob(val source: String) {
    @Volatile var state = "running"
    @Volatile var step: String? = "Starting"
    val counts = ConcurrentHashMap<String, Int>()
    val problems = mutableListOf<String>()
    val startedAt = Date()
    @Volatile var finishedAt: Date? = null

    fun add(kind: String, n: Int = 1) = counts.merge(kind, n, Int::plus)
    fun problem(text: String) = synchronized(problems) { if (problems.size < 30) problems.add(text) }
    fun toDTO() = ImportJobDTO(state, source, step, counts.toMap(), synchronized(problems) { problems.toList() }, startedAt, finishedAt)
}

/**
 * Copies a project from another SparkyTC server (one that ran on its own) into a project here, over that server's API
 * with the tester's own sign-in there: suites and sections, shared steps, properties, test cases with their steps and
 * files, test plans, builds, and test runs with every result (notes, step results, evidence, device and time), keeping
 * their dates and who did what. People are matched by username, or by name; anyone not found gets an inactive account
 * with their name, which becomes theirs when they first sign in with that username (as Trackr's sign-in does).
 * What was copied is remembered (imported_items), so copying again only adds what's new; runs already copied stay
 * as they were copied.
 */
@Service
class ProjectImportService(
    private val jdbc: JdbcTemplate,
    private val projectRepository: WorkspaceProjectRepository,
    private val projectAccessService: ProjectAccessService,
    private val transactions: TransactionTemplate,
    @org.springframework.beans.factory.annotation.Value("\${sparkytc.import.allowed-hosts:}") allowedHosts: String,
) {
    /** Servers an admin allows copying from (SPARKYTC_IMPORT_HOSTS); none listed = any but this machine's own addresses. */
    private val allowed = allowedHosts.split(',').map { it.trim().lowercase() }.filter { it.isNotEmpty() }.toSet()
    // sign-ins to other servers per person, to keep this from being used to probe the network
    private val attempts = ConcurrentHashMap<Long, MutableList<Long>>()
    private val log = LoggerFactory.getLogger(ProjectImportService::class.java)
    private val mapper = jacksonObjectMapper()
    private val http = HttpClient.newBuilder()
        .proxy(ProxySelector.getDefault())
        .connectTimeout(Duration.ofSeconds(15))
        .followRedirects(HttpClient.Redirect.NEVER)
        .build()
    private val connections = ConcurrentHashMap<String, Remote>()
    private val jobs = ConcurrentHashMap<Long, ImportJob>()

    private fun targetProject(projectShortCode: String) =
        requireNotNull(projectRepository.findByProjectShortCode(projectShortCode)) { "No project found" }.also {
            projectAccessService.requireAccess(it)
            projectAccessService.requireEditTestCases(it)
        }

    private fun me() = requireNotNull(CurrentUser.get()) { "Sign in first" }

    // ---------------- connecting to the other server ----------------

    /** Signs in to the other server (its API, or the same host on port 8080) and lists the projects it shows them. */
    fun connect(projectShortCode: String, request: ImportConnectDTO): ImportConnectionDTO {
        targetProject(projectShortCode)
        val user = me()
        require(request.username.isNotBlank() && request.password.isNotEmpty()) { "Enter your username and password on that server" }
        val recent = attempts.computeIfAbsent(user.id) { mutableListOf() }
        synchronized(recent) {
            recent.removeIf { it < System.currentTimeMillis() - 10 * 60_000 }
            require(recent.size < 10) { "Too many tries. Wait a few minutes and try again." }
            recent.add(System.currentTimeMillis())
        }
        connections.entries.removeIf { it.value.expires < System.currentTimeMillis() }
        var lastError = "SparkyTC didn't answer at ${request.url.trim()}"
        for (api in candidates(request.url)) {
            val login = try {
                send("POST", "$api/api/v1/auth/login", null, mapper.writeValueAsString(mapOf("username" to request.username.trim(), "password" to request.password)))
            } catch (e: Exception) {
                lastError = "Nothing answered at $api" + (e.message?.let { ": $it" } ?: "")
                continue
            }
            val body = json(login.body()) ?: continue // not SparkyTC's API (e.g. its web pages): try the next address
            if (login.statusCode() != 200) {
                throw IllegalArgumentException(body.path("message").asText(null) ?: "That server refused the sign-in")
            }
            val token = body.path("data").path("token").asText(null) ?: continue
            val admin = body.path("data").path("user").path("role").asText("") == "ADMIN"
            val id = UUID.randomUUID().toString()
            val remote = Remote(api, token, user.id, admin, System.currentTimeMillis() + 30 * 60_000)
            connections[id] = remote
            val projects = get(remote, "/api/v1/workspace/projects").path("data").map {
                ImportRemoteProjectDTO(it.path("projectID").asText(), it.path("title").asText(), it.path("projectShortCode").asText())
            }
            return ImportConnectionDTO(id, api, projects)
        }
        throw IllegalArgumentException("$lastError. Use the address of that SparkyTC (its API is usually on port 8080).")
    }

    /** The address given, and the same host on port 8080, where SparkyTC's API usually is. */
    private fun candidates(url: String): List<String> {
        val given = url.trim().trimEnd('/').let { if (it.startsWith("http://") || it.startsWith("https://")) it else "http://$it" }
        val uri = try { URI(given) } catch (e: Exception) { throw IllegalArgumentException("That isn't a web address") }
        require(uri.host != null && (uri.scheme == "http" || uri.scheme == "https")) { "That isn't a web address" }
        val host = uri.host.lowercase().trim('[', ']')
        if (allowed.isNotEmpty()) {
            require(host in allowed) { "Copying from $host isn't allowed on this server. An admin lists the servers people may copy from (SPARKYTC_IMPORT_HOSTS)." }
        } else {
            // never this machine's own services, the cloud's metadata address or other link-local ones
            val addresses = try { InetAddress.getAllByName(uri.host).toList() } catch (e: Exception) { throw IllegalArgumentException("Can't find the server ${uri.host}") }
            require(addresses.none { it.isLoopbackAddress || it.isLinkLocalAddress || it.isAnyLocalAddress || it.isMulticastAddress || (it is Inet4Address && it.hostAddress.startsWith("169.254.")) }) {
                "That address can't be used. An admin can allow a server on this machine with SPARKYTC_IMPORT_HOSTS."
            }
        }
        val base = "${uri.scheme}://${uri.rawAuthority}${uri.rawPath.orEmpty().trimEnd('/')}"
        val api = "${uri.scheme}://${uri.host}:8080"
        return listOf(base, api).distinct()
    }

    private fun send(method: String, url: String, token: String?, body: String? = null): HttpResponse<String> {
        val builder = HttpRequest.newBuilder(URI(url)).timeout(Duration.ofSeconds(60)).header("Accept", "application/json")
        token?.let { builder.header("Authorization", "Bearer $it") }
        if (body != null) builder.header("Content-Type", "application/json").method(method, HttpRequest.BodyPublishers.ofString(body))
        else builder.method(method, HttpRequest.BodyPublishers.noBody())
        return http.send(builder.build(), HttpResponse.BodyHandlers.ofString())
    }

    private fun json(text: String): JsonNode? = try { mapper.readTree(text)?.takeIf { it.isObject } } catch (e: Exception) { null }

    private fun get(remote: Remote, path: String): JsonNode {
        val response = send("GET", remote.api + path, remote.token)
        val body = json(response.body())
        if (response.statusCode() != 200 || body == null) {
            throw IllegalStateException("$path: ${body?.path("message")?.asText(null) ?: "error ${response.statusCode()}"}")
        }
        return body
    }

    private fun download(remote: Remote, attachmentID: String): ByteArray {
        val request = HttpRequest.newBuilder(URI("${remote.api}/api/v1/workspace/attachments/$attachmentID"))
            .timeout(Duration.ofMinutes(5)).header("Authorization", "Bearer ${remote.token}").GET().build()
        val response = http.send(request, HttpResponse.BodyHandlers.ofByteArray())
        check(response.statusCode() == 200) { "file $attachmentID: error ${response.statusCode()}" }
        return response.body()
    }

    // ---------------- the copy ----------------

    fun start(projectShortCode: String, request: ImportStartDTO): ImportJobDTO {
        val project = targetProject(projectShortCode)
        val user = me()
        val remote = connections[request.connection]?.takeIf { it.ownerID == user.id && it.expires > System.currentTimeMillis() }
            ?: throw IllegalArgumentException("Sign in to the other server again")
        require(request.remoteProjectShortCode.isNotBlank()) { "Choose the project to copy" }
        jobs[project.id]?.let { require(it.state != "running") { "A copy into this project is running already" } }
        val job = ImportJob("${request.remoteProjectShortCode} on ${remote.api}")
        jobs[project.id] = job
        Thread({
            try {
                Copy(remote, request.remoteProjectShortCode, project.id, user.id, job).run()
                job.state = "done"
            } catch (e: Exception) {
                log.warn("Copying ${job.source} failed", e)
                job.problem(e.message ?: e.javaClass.simpleName)
                job.state = "failed"
            } finally {
                job.step = null
                job.finishedAt = Date()
            }
        }, "sparkytc-import-$projectShortCode").apply { isDaemon = true }.start()
        return job.toDTO()
    }

    fun status(projectShortCode: String): ImportJobDTO? = jobs[targetProject(projectShortCode).id]?.toDTO()

    /** One copy of a project: the other server's ids are mapped to the rows made here. */
    private inner class Copy(val remote: Remote, val code: String, val projectID: Long, val importerID: Long, val job: ImportJob) {
        lateinit var source: String
        val remoteCode = code.trim()
        val userByName = HashMap<String, Long?>()
        val usernameOfRemoteID = HashMap<String, String>()
        val nameOfRemoteID = HashMap<String, String>()
        val properties = HashMap<String, Long>()

        fun run() {
            job.step = "Reading the project"
            val remoteProject = get(remote, "/api/v1/workspace/projects").path("data").firstOrNull { it.path("projectShortCode").asText() == remoteCode }
                ?: throw IllegalArgumentException("$remoteCode isn't on that server, or you can't open it there")
            // what came from that project into this one: copying it into another project starts over
            source = "$projectID|${remote.api}|${remoteProject.path("projectID").asText()}"
            readPeople()
            job.step = "Properties"; copyProperties()
            job.step = "Suites and sections"; copySections()
            job.step = "Shared steps"; copySharedSteps()
            job.step = "Test cases"
            get(remote, "/api/v1/workspace/test-cases/$remoteCode").path("data").forEach { testCase(it) }
            job.step = "Test plans"; copyPlans()
            job.step = "Builds"; copyBuilds()
            copyRuns()
        }

        // ---- remembering what came from where ----
        fun mapped(kind: String, id: String?): Long? = id?.let {
            jdbc.queryForList("SELECT target_id FROM imported_items WHERE source = ? AND kind = ? AND source_id = ?", Long::class.java, source, kind, it).firstOrNull()
        }

        fun remember(kind: String, id: String, target: Long) {
            jdbc.update("INSERT INTO imported_items (source, kind, source_id, target_id) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING", source, kind, id, target)
        }

        fun insert(sql: String, vararg args: Any?): Long = jdbc.queryForObject("$sql RETURNING id", Long::class.java, *args)!!

        fun text(node: JsonNode, field: String): String? = node.path(field).takeIf { !it.isMissingNode && !it.isNull }?.asText()

        fun time(node: JsonNode, field: String): Timestamp? {
            val value = node.path(field)
            return when {
                value.isNumber -> Timestamp(value.asLong())
                value.isTextual -> try { Timestamp.from(Instant.parse(value.asText())) } catch (e: Exception) { null }
                else -> null
            }
        }

        fun <T> inTransaction(what: String, block: () -> T): T? = try {
            transactions.execute { block() }
        } catch (e: Exception) {
            log.warn("Copying $what failed", e)
            job.problem("$what: ${e.message ?: e.javaClass.simpleName}")
            null
        }

        // ---- people ----
        fun readPeople() {
            get(remote, "/api/v1/workspace/projects/$remoteCode/users").path("data").forEach {
                nameOfRemoteID[it.path("userID").asText()] = it.path("displayName").asText()
            }
            // admins there also see usernames, the surest match
            if (remote.admin) {
                runCatching { get(remote, "/api/v1/admin/users") }.getOrNull()?.path("data")?.forEach {
                    usernameOfRemoteID[it.path("userID").asText()] = it.path("username").asText()
                    nameOfRemoteID[it.path("userID").asText()] = it.path("displayName").asText()
                }
            }
        }

        /** Someone of the other server here: by username, by name, or a new inactive account with their name. */
        fun person(name: String?, remoteID: String? = null): Long? {
            val displayName = remoteID?.let { nameOfRemoteID[it] } ?: name ?: return null
            if (displayName.isBlank()) return null
            val username = remoteID?.let { usernameOfRemoteID[it] }
                ?: usernameOfRemoteID.entries.firstOrNull { nameOfRemoteID[it.key] == displayName }?.value
            val key = "${username ?: ""}|$displayName"
            return userByName.getOrPut(key) {
                username?.let { jdbc.queryForList("SELECT id FROM users WHERE lower(username) = lower(?)", Long::class.java, it).firstOrNull() }
                    ?: jdbc.queryForList("SELECT id FROM users WHERE lower(display_name) = lower(?) ORDER BY is_active DESC, id", Long::class.java, displayName).firstOrNull()
                    ?: run {
                        val wanted = (username ?: displayName.lowercase().replace(Regex("[^a-z0-9._-]+"), ".").trim('.')).ifBlank { "tester" }.take(40).padEnd(3, '_')
                        var free = wanted
                        var n = 2
                        while (jdbc.queryForObject("SELECT count(*) FROM users WHERE lower(username) = lower(?)", Long::class.java, free)!! > 0) free = "$wanted${n++}"
                        job.add("people")
                        // no password works ("!" isn't a hash) and it's inactive until they sign in with that username
                        insert("INSERT INTO users (username, display_name, password_hash, role, is_active) VALUES (?, ?, '!', 'TESTER', false)", free, displayName)
                    }
            }
        }

        // ---- what test cases use ----
        fun copyProperties() {
            get(remote, "/api/v1/workspace/properties").path("data").forEach { p ->
                val id = p.path("propertyConfigurationID").asText()
                val title = p.path("title").asText()
                val type = p.path("propertyType").asText()
                val local = jdbc.queryForList(
                    "SELECT id FROM property_configurations WHERE lower(title) = lower(?) AND property_type = ? AND source = ?",
                    Long::class.java, title, type, p.path("source").asText(),
                ).firstOrNull() ?: run {
                    val options = p.path("selectOptions").takeIf { it.isArray }?.map { it.asText() }
                    job.add("properties")
                    jdbc.queryForObject(
                        "INSERT INTO property_configurations (source, title, property_type, is_required, default_value, select_options) VALUES (?, ?, ?, ?, ?, ?::text[]) RETURNING id",
                        Long::class.java, p.path("source").asText(), title, type, p.path("isRequired").asBoolean(false), text(p, "defaultValue"), options?.let { pgArray(it) },
                    )!!
                }
                properties[id] = local
            }
        }

        fun pgArray(items: List<String>) = items.joinToString(",", "{", "}") { "\"" + it.replace("\\", "\\\\").replace("\"", "\\\"") + "\"" }

        fun copySections() {
            val sections = get(remote, "/api/v1/workspace/projects/$remoteCode/sections").path("data").toList()
            val done = HashSet<String>()
            // parents first
            while (done.size < sections.size) {
                val ready = sections.filter { it.path("sectionID").asText() !in done && (text(it, "parentID") == null || text(it, "parentID") in done) }
                if (ready.isEmpty()) break
                ready.forEach { s ->
                    val id = s.path("sectionID").asText()
                    done.add(id)
                    if (mapped("section", id) != null) return@forEach
                    val parent = mapped("section", text(s, "parentID"))
                    val name = s.path("name").asText()
                    // the same suite here already: the test cases go into it
                    val local = jdbc.queryForList(
                        "SELECT id FROM test_case_sections WHERE project_id = ? AND name = ? AND parent_id IS NOT DISTINCT FROM ?",
                        Long::class.java, projectID, name, parent,
                    ).firstOrNull() ?: insert(
                        "INSERT INTO test_case_sections (project_id, parent_id, name, position) VALUES (?, ?, ?, ?)",
                        projectID, parent, name, s.path("position").asInt(0),
                    ).also { job.add("sections") }
                    remember("section", id, local)
                }
            }
        }

        fun copySharedSteps() {
            get(remote, "/api/v1/workspace/projects/$remoteCode/shared-steps").path("data").forEach { sharedStep(it) }
        }

        fun sharedStep(s: JsonNode): Long? {
            val id = s.path("sharedStepID").asText()
            mapped("shared-step", id)?.let { return it }
            val name = s.path("name").asText()
            val local = jdbc.queryForList("SELECT id FROM shared_steps WHERE project_id = ? AND name = ?", Long::class.java, projectID, name).firstOrNull()
                ?: insert("INSERT INTO shared_steps (project_id, name) VALUES (?, ?)", projectID, name).also { step ->
                    s.path("items").forEachIndexed { i, item ->
                        jdbc.update("INSERT INTO shared_step_items (shared_step_id, position, action, expected) VALUES (?, ?, ?, ?)", step, i, item.path("action").asText(), text(item, "expected"))
                    }
                    job.add("sharedSteps")
                }
            remember("shared-step", id, local)
            return local
        }

        /** The section for test cases whose own didn't come over. */
        fun fallbackSection(): Long = mapped("section", "imported") ?: (
            jdbc.queryForList("SELECT id FROM test_case_sections WHERE project_id = ? AND parent_id IS NULL AND name = 'Imported'", Long::class.java, projectID).firstOrNull()
                ?: insert("INSERT INTO test_case_sections (project_id, parent_id, name, position) VALUES (?, NULL, 'Imported', 9999)", projectID)
            ).also { remember("section", "imported", it) }

        /** The next free number of a kind in this project, keeping the other server's when it's free. */
        fun number(table: String, column: String, wanted: Long): Long {
            val taken = jdbc.queryForObject("SELECT count(*) FROM $table WHERE project_id = ? AND $column = ?", Long::class.java, projectID, wanted)!! > 0
            return if (!taken) wanted else jdbc.queryForObject("SELECT coalesce(max($column), 0) + 1 FROM $table WHERE project_id = ?", Long::class.java, projectID)!!
        }

        /** A test case with its steps, labels, properties, files and issue links. */
        fun testCase(t: JsonNode): Long? {
            val id = t.path("testCaseID").asText()
            mapped("test-case", id)?.let { return it }
            val number = t.path("testCaseNumber").asLong()
            return inTransaction("Test case ${t.path("title").asText()}") {
                val local = insert(
                    """INSERT INTO test_cases (creation_date, modify_date, project_id, test_case_number, title, description, test_instructions,
                        created_by_id, updated_by_id, is_archived, section_id, format) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    time(t, "creationDate") ?: Timestamp(System.currentTimeMillis()), time(t, "modifyDate") ?: time(t, "creationDate") ?: Timestamp(System.currentTimeMillis()),
                    projectID, number("test_cases", "test_case_number", number), t.path("title").asText(), text(t, "description"), text(t, "testInstructions"),
                    person(text(t, "createdBy")), person(text(t, "updatedBy")), t.path("isArchived").asBoolean(false),
                    mapped("section", text(t, "sectionID")) ?: fallbackSection(), t.path("format").asText("TEXT"),
                )
                t.path("labels").forEach { jdbc.update("INSERT INTO test_case_labels (test_case_id, name) VALUES (?, ?) ON CONFLICT DO NOTHING", local, it.asText()) }
                t.path("propertyValues").fields().forEach { (property, value) ->
                    properties[property]?.let { jdbc.update("INSERT INTO test_case_property_values (test_case_id, property_configuration_id, value) VALUES (?, ?, ?)", local, it, value.asText()) }
                }
                t.path("steps").forEachIndexed { i, step ->
                    val shared = step.path("sharedStep").takeIf { it.isObject }?.let { sharedStep(it) }
                    jdbc.update("INSERT INTO test_case_steps (test_case_id, position, action, expected, shared_step_id) VALUES (?, ?, ?, ?, ?)", local, i, text(step, "action"), text(step, "expected"), shared)
                }
                t.path("attachments").forEach { attachment(it, testCase = local) }
                t.path("jiraLinks").forEach { link ->
                    jdbc.update("INSERT INTO test_case_jira_links (creation_date, test_case_id, issue_key, issue_url) VALUES (?, ?, ?, ?)", time(link, "creationDate"), local, link.path("issueKey").asText(), link.path("issueURL").asText())
                }
                remember("test-case", id, local)
                job.add("testCases")
                local
            }
        }

        fun attachment(a: JsonNode, testCase: Long? = null, result: Long? = null) {
            val id = a.path("attachmentID").asText()
            if (mapped("attachment", id) != null) return
            val data = download(remote, id)
            val local = insert(
                "INSERT INTO test_case_attachments (creation_date, modify_date, test_case_id, test_case_result_id, file_name, content_type, file_size, uploaded_by_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                time(a, "creationDate"), time(a, "creationDate"), testCase, result, a.path("fileName").asText(), a.path("contentType").asText("application/octet-stream"), data.size.toLong(), person(text(a, "uploadedBy")),
            )
            jdbc.update("INSERT INTO test_case_attachment_contents (attachment_id, data) VALUES (?, ?)", local, data)
            remember("attachment", id, local)
            job.add("files")
        }

        // ---- plans, builds and runs ----
        fun copyPlans() {
            get(remote, "/api/v1/workspace/projects/$remoteCode/test-plans").path("data").forEach { p ->
                val id = p.path("testPlanID").asText()
                if (mapped("test-plan", id) != null) return@forEach
                inTransaction("Test plan ${p.path("name").asText()}") {
                    val local = insert(
                        "INSERT INTO test_plans (modify_date, project_id, name, description, created_by_id, updated_by_id) VALUES (?, ?, ?, ?, ?, ?)",
                        time(p, "modifyDate") ?: Timestamp(System.currentTimeMillis()), projectID, p.path("name").asText(), text(p, "description"), person(text(p, "createdBy")), person(text(p, "updatedBy")),
                    )
                    p.path("sectionIDs").forEach { s -> mapped("section", s.asText())?.let { jdbc.update("INSERT INTO test_plan_sections (test_plan_id, section_id) VALUES (?, ?) ON CONFLICT DO NOTHING", local, it) } }
                    p.path("labels").forEach { jdbc.update("INSERT INTO test_plan_labels (test_plan_id, name) VALUES (?, ?) ON CONFLICT DO NOTHING", local, it.asText()) }
                    p.path("testCaseIDs").forEach { c -> mapped("test-case", c.asText())?.let { jdbc.update("INSERT INTO test_plan_test_cases (test_plan_id, test_case_id) VALUES (?, ?) ON CONFLICT DO NOTHING", local, it) } }
                    remember("test-plan", id, local)
                    job.add("testPlans")
                }
            }
        }

        fun copyBuilds() {
            // oldest first: the newest is the project's current build here too
            get(remote, "/api/v1/workspace/projects/$remoteCode/builds").path("data").toList()
                .sortedBy { time(it, "creationDate")?.time ?: 0L }.forEach { build(it) }
        }

        fun build(b: JsonNode?): Long? {
            if (b == null || !b.isObject) return null
            val id = b.path("buildID").asText()
            mapped("build", id)?.let { return it }
            val number = b.path("buildNumber").asText()
            val local = jdbc.queryForList("SELECT id FROM project_builds WHERE project_id = ? AND build_number = ?", Long::class.java, projectID, number).firstOrNull()
                ?: insert("INSERT INTO project_builds (creation_date, modify_date, project_id, build_number, created_by_id) VALUES (?, ?, ?, ?, ?)", time(b, "creationDate"), time(b, "creationDate"), projectID, number, person(text(b, "createdBy")))
                    .also { job.add("builds") }
            remember("build", id, local)
            return local
        }

        fun copyRuns() {
            val runs = get(remote, "/api/v1/workspace/test-runs/$remoteCode").path("data").toList().sortedBy { it.path("testRunNumber").asLong() }
            runs.forEachIndexed { i, r ->
                val id = r.path("testRunID").asText()
                if (mapped("test-run", id) != null) return@forEachIndexed
                job.step = "Test runs (${i + 1} of ${runs.size})"
                val caseRuns = get(remote, "/api/v1/workspace/test-case-runs/$remoteCode/${r.path("testRunNumber").asLong()}").path("data").toList()
                // the test cases a run used that are archived there now
                caseRuns.forEach { testCase(it.path("testCase")) }
                inTransaction("Test run ${r.path("title").asText()}") {
                    val local = insert(
                        """INSERT INTO test_runs (creation_date, modify_date, project_id, test_run_number, status, title, description, created_by_id, build_id,
                            track_time, time_override_seconds, test_plan_id, is_automated) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        time(r, "creationDate"), time(r, "creationDate"), projectID, number("test_runs", "test_run_number", r.path("testRunNumber").asLong()),
                        r.path("status").asText(), r.path("title").asText(), text(r, "description"), person(text(r, "createdBy")), build(r.path("build")),
                        r.path("trackTime").asBoolean(false), r.path("timeOverrideSeconds").takeIf { it.isNumber }?.asLong(), mapped("test-plan", text(r, "testPlanID")), r.path("automated").asBoolean(false),
                    )
                    r.path("assignees").forEach { a -> person(text(a, "displayName"), text(a, "userID"))?.let { jdbc.update("INSERT INTO test_run_assignees (test_run_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING", local, it) } }
                    caseRuns.forEach { caseRun(it, local) }
                    remember("test-run", id, local)
                    job.add("testRuns")
                }
            }
        }

        fun caseRun(c: JsonNode, run: Long) {
            val testCase = mapped("test-case", c.path("testCase").path("testCaseID").asText()) ?: return
            val executedBy = person(text(c, "executedBy"))
            val device = c.path("device")
            val local = insert(
                """INSERT INTO test_case_runs (creation_date, modify_date, test_run_id, test_case_id, status, title, description, test_instructions, notes,
                    executed_by_id, assigned_to_id, executed_at, format, device_ref, device_name, device_model, device_version)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                time(c, "creationDate"), time(c, "executedAt") ?: time(c, "creationDate"), run, testCase, c.path("status").asText(), c.path("title").asText(),
                text(c, "description"), text(c, "testInstructions"), text(c, "notes"), executedBy,
                c.path("assignedTo").takeIf { it.isObject }?.let { person(text(it, "displayName"), text(it, "userID")) },
                time(c, "executedAt"), c.path("format").asText("TEXT"), text(device, "ref"), text(device, "name"), text(device, "model"), text(device, "version"),
            )
            val steps = HashMap<String, Long>()
            c.path("steps").forEachIndexed { i, s ->
                steps[s.path("stepID").asText()] = insert(
                    "INSERT INTO test_case_run_steps (test_case_run_id, position, action, expected, shared_step_name) VALUES (?, ?, ?, ?, ?)",
                    local, i, s.path("action").asText(), text(s, "expected"), text(s, "sharedStepName"),
                )
            }
            c.path("results").forEach { r ->
                val d = r.path("device")
                val result = insert(
                    """INSERT INTO test_case_results (creation_date, test_case_run_id, status, notes, recorded_by_id, recorded_at, report,
                        device_ref, device_name, device_model, device_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    time(r, "recordedAt"), local, r.path("status").asText(), text(r, "notes"), person(text(r, "recordedBy"), text(r, "recordedByID")),
                    time(r, "recordedAt") ?: Timestamp(System.currentTimeMillis()), text(r, "report"), text(d, "ref"), text(d, "name"), text(d, "model"), text(d, "version"),
                )
                r.path("stepResults").forEach { s ->
                    steps[s.path("stepID").asText()]?.let { step ->
                        jdbc.update("INSERT INTO test_case_result_steps (test_case_result_id, test_case_run_step_id, status, actual) VALUES (?, ?, ?, ?)", result, step, text(s, "status"), text(s, "actual"))
                    }
                }
                r.path("attachments").forEach { attachment(it, result = result) }
                job.add("results")
            }
            // the time spent, as one entry ending when the result was recorded
            val seconds = c.path("timeSeconds").asLong(0)
            val end = time(c, "executedAt")
            if (seconds > 0 && end != null) {
                jdbc.update(
                    "INSERT INTO time_entries (test_case_run_id, user_id, started_at, ended_at, is_manual) VALUES (?, ?, ?, ?, true)",
                    local, executedBy, Timestamp(end.time - seconds * 1000), end,
                )
            }
        }
    }
}
