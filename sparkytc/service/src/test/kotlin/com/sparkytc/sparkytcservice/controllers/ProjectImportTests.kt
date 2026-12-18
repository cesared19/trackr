package com.sparkytc.sparkytcservice.controllers

import com.fasterxml.jackson.databind.JsonNode
import com.fasterxml.jackson.databind.ObjectMapper
import com.sparkytc.sparkytcservice.auth.AdminBootstrap
import com.sparkytc.sparkytcservice.database.DatabaseMigrator
import com.sparkytc.sparkytcservice.dto.auth.CreateUserDTO
import com.sparkytc.sparkytcservice.dto.auth.UserRole
import com.sparkytc.sparkytcservice.dto.projects.CreateWorkspaceProjectDTO
import com.sparkytc.sparkytcservice.dto.testcases.CreateTestCaseDTO
import com.sparkytc.sparkytcservice.dto.steps.TestCaseFormat
import com.sparkytc.sparkytcservice.dto.steps.StepInputDTO
import com.sparkytc.sparkytcservice.dto.testruns.CreateTestRunDTO
import com.sparkytc.sparkytcservice.dto.testruns.TestCaseRunStatus
import com.sparkytc.sparkytcservice.dto.testruns.UpdateTestCaseRunDTO
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import org.springframework.http.MediaType
import org.springframework.jdbc.core.JdbcTemplate
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.MockMvc
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status
import org.springframework.web.context.WebApplicationContext
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import java.util.UUID
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Copying a project from another SparkyTC server (ProjectImportService). The other server is this one, reached over
 * HTTP on its port, so the copy goes through the same API as with a real one.
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Testcontainers
class ProjectImportTests {

    companion object {
        @Container
        private val postgresContainer = PostgreSQLContainer<Nothing>("postgres:latest").apply {
            withDatabaseName("testdb")
            withUsername("test")
            withPassword("test")
        }

        @JvmStatic
        @DynamicPropertySource
        fun properties(registry: DynamicPropertyRegistry) {
            registry.add("spring.datasource.url", postgresContainer::getJdbcUrl)
            registry.add("spring.datasource.username", postgresContainer::getUsername)
            registry.add("spring.datasource.password", postgresContainer::getPassword)
            // the "other server" is this one, on this machine: an admin allows it by name
            registry.add("sparkytc.import.allowed-hosts") { "127.0.0.1" }
        }
    }

    @LocalServerPort private var port = 0
    @Autowired private lateinit var databaseMigrator: DatabaseMigrator
    @Autowired private lateinit var adminBootstrap: AdminBootstrap
    @Autowired private lateinit var context: WebApplicationContext
    @Autowired private lateinit var objectMapper: ObjectMapper
    @Autowired private lateinit var jdbc: JdbcTemplate

    private lateinit var admin: MockMvc
    private lateinit var tester: MockMvc
    private lateinit var testerID: String

    @BeforeEach
    fun beforeEach() {
        databaseMigrator.run()
        adminBootstrap.run()
        admin = TestAuth.authenticatedMockMvc(context, TestAuth.login(context, objectMapper))
        val stamp = System.nanoTime().toString().takeLast(6)
        val username = "copier$stamp"
        val created = admin.perform(post("/api/v1/admin/users")
            .contentType(MediaType.APPLICATION_JSON)
            .content(objectMapper.writeValueAsString(CreateUserDTO(username, "Copier", UserRole.TESTER, "copier-password"))))
            .andExpect(status().isOk)
            .andReturn()
        testerID = objectMapper.readTree(created.response.contentAsString).get("data").get("userID").asText()
        tester = TestAuth.authenticatedMockMvc(context, TestAuth.login(context, objectMapper, username, "copier-password"))
    }

    @Test
    fun `testers copy a project from the server they used before into theirs, and copying again only adds what's new`() {
        val (old, new) = newCodes()
        createProject("Old", old)
        createProject("New", new)
        assignProjects(new)

        // on the "other server": a suite, a test case in steps, a build and a run with a result
        val section = body(admin.perform(post("/api/v1/workspace/projects/$old/sections").contentType(MediaType.APPLICATION_JSON)
            .content(objectMapper.writeValueAsString(mapOf("name" to "Login"))))).get("sectionID").asText()
        admin.perform(post("/api/v1/workspace/test-cases/$old").contentType(MediaType.APPLICATION_JSON)
            .content(objectMapper.writeValueAsString(CreateTestCaseDTO(
                "Sign in", "The happy path", null, requiredValues(), sectionID = UUID.fromString(section), labels = listOf("smoke"),
                format = TestCaseFormat.STEPS, steps = listOf(StepInputDTO(action = "Open the app", expected = "Sign-in shows")),
            )))).andExpect(status().isOk)
        val testCaseID = data(admin, "/api/v1/workspace/test-cases/$old")[0].get("testCaseID").asText()
        val build = body(admin.perform(post("/api/v1/workspace/projects/$old/builds").contentType(MediaType.APPLICATION_JSON)
            .content(objectMapper.writeValueAsString(mapOf("buildNumber" to "1.0 (100)"))))).get("buildID").asText()
        admin.perform(post("/api/v1/workspace/test-runs/$old").contentType(MediaType.APPLICATION_JSON)
            .content(objectMapper.writeValueAsString(CreateTestRunDTO("Release", null, listOf(UUID.fromString(testCaseID)), buildID = UUID.fromString(build)))))
            .andExpect(status().isOk)
        val caseRun = data(admin, "/api/v1/workspace/test-case-runs/$old/1")[0]
        admin.perform(put("/api/v1/workspace/test-case-runs/${caseRun.get("testCaseRunID").asText()}").contentType(MediaType.APPLICATION_JSON)
            .content(objectMapper.writeValueAsString(UpdateTestCaseRunDTO(TestCaseRunStatus.PASS, "Works")))).andExpect(status().isOk)

        // the tester signs in there (as the admin of that server) and copies it into the project they test
        val connection = body(tester.perform(post("/api/v1/workspace/projects/$new/import/connect").contentType(MediaType.APPLICATION_JSON)
            .content(objectMapper.writeValueAsString(mapOf("url" to "http://127.0.0.1:$port", "username" to TestAuth.ADMIN_USERNAME, "password" to TestAuth.ADMIN_PASSWORD)))))
        assertTrue(connection.get("projects").any { it.get("projectShortCode").asText() == old })
        val first = copy(new, connection.get("connection").asText(), old)
        assertEquals("done", first.get("state").asText(), first.toString())
        assertEquals(1, first.get("counts").get("testCases").asInt())
        assertEquals(1, first.get("counts").get("testRuns").asInt())
        assertEquals(1, first.get("counts").get("results").asInt())

        val copied = data(tester, "/api/v1/workspace/test-cases/$new")
        assertEquals(1, copied.size())
        assertEquals("Sign in", copied[0].get("title").asText())
        assertEquals("STEPS", copied[0].get("format").asText())
        assertEquals("Open the app", copied[0].get("steps")[0].get("action").asText())
        assertEquals(listOf("smoke"), copied[0].get("labels").map { it.asText() })
        val runs = data(tester, "/api/v1/workspace/test-runs/$new")
        assertEquals("1.0 (100)", runs[0].get("build").get("buildNumber").asText())
        val result = data(tester, "/api/v1/workspace/test-case-runs/$new/${runs[0].get("testRunNumber").asLong()}")[0].get("results")[0]
        assertEquals("PASS", result.get("status").asText())
        assertEquals("Works", result.get("notes").asText())
        // the same person, by username: the admin here
        assertEquals(caseRun.get("testCase").get("createdBy").asText(), copied[0].get("createdBy").asText())

        // again: nothing new
        val again = copy(new, connection.get("connection").asText(), old)
        assertEquals("done", again.get("state").asText())
        assertEquals(0, again.get("counts").size(), again.toString())
        assertEquals(1, data(tester, "/api/v1/workspace/test-cases/$new").size())

        // into another project, it's all copied again
        val other = "${new}B"
        createProject("Other", other)
        assignProjects(new, other)
        val second = copy(other, connection.get("connection").asText(), old)
        assertEquals(1, second.get("counts").get("testCases").asInt(), second.toString())
        assertEquals(1, second.get("counts").get("testRuns").asInt())
    }

    @Test
    fun `only people who may change a project's test cases copy into it`() {
        val (old, new) = newCodes()
        createProject("Old", old)
        createProject("New", new)
        assignProjects(new)
        val request = objectMapper.writeValueAsString(mapOf("url" to "http://127.0.0.1:$port", "username" to TestAuth.ADMIN_USERNAME, "password" to TestAuth.ADMIN_PASSWORD))
        // a project they can't open
        tester.perform(post("/api/v1/workspace/projects/$old/import/connect").contentType(MediaType.APPLICATION_JSON).content(request))
            .andExpect(status().isBadRequest)
        // one they open but may not change the test cases of (inside Trackr, its permissions say so)
        jdbc.update(
            "UPDATE project_members SET can_edit_test_cases = false WHERE user_id = (SELECT id FROM users WHERE external_id = ?::uuid)",
            testerID,
        )
        tester.perform(post("/api/v1/workspace/projects/$new/import/connect").contentType(MediaType.APPLICATION_JSON).content(request))
            .andExpect(status().isForbidden)
        // and a wrong password there says so
        jdbc.update("UPDATE project_members SET can_edit_test_cases = true WHERE user_id = (SELECT id FROM users WHERE external_id = ?::uuid)", testerID)
        // a server the admin didn't list is refused before anything is sent
        val unlisted = tester.perform(post("/api/v1/workspace/projects/$new/import/connect").contentType(MediaType.APPLICATION_JSON)
            .content(objectMapper.writeValueAsString(mapOf("url" to "http://localhost:$port", "username" to "x", "password" to "y"))))
            .andExpect(status().isBadRequest).andReturn()
        assertTrue(unlisted.response.contentAsString.contains("isn't allowed"))
        tester.perform(post("/api/v1/workspace/projects/$new/import/connect").contentType(MediaType.APPLICATION_JSON)
            .content(objectMapper.writeValueAsString(mapOf("url" to "http://127.0.0.1:$port", "username" to TestAuth.ADMIN_USERNAME, "password" to "wrong"))))
            .andExpect(status().isBadRequest)
    }

    private fun newCodes(): Pair<String, String> {
        val n = System.nanoTime().toString().takeLast(5)
        return "OLD$n" to "NEW$n"
    }

    private fun copy(project: String, connection: String, from: String): JsonNode {
        tester.perform(post("/api/v1/workspace/projects/$project/import").contentType(MediaType.APPLICATION_JSON)
            .content(objectMapper.writeValueAsString(mapOf("connection" to connection, "remoteProjectShortCode" to from))))
            .andExpect(status().isOk)
        repeat(150) {
            val job = data(tester, "/api/v1/workspace/projects/$project/import")
            if (job.get("state").asText() != "running") return job
            Thread.sleep(200)
        }
        throw AssertionError("The copy didn't finish")
    }

    private fun createProject(title: String, shortCode: String) {
        admin.perform(post("/api/v1/workspace/projects").contentType(MediaType.APPLICATION_JSON)
            .content(objectMapper.writeValueAsString(CreateWorkspaceProjectDTO(title, shortCode, null))))
            .andExpect(status().isOk)
    }

    private fun assignProjects(vararg shortCodes: String) {
        val projectIDs = data(admin, "/api/v1/workspace/projects")
            .filter { it.get("projectShortCode").asText() in shortCodes }
            .map { it.get("projectID").asText() }
        admin.perform(put("/api/v1/admin/users/$testerID/projects").contentType(MediaType.APPLICATION_JSON)
            .content(objectMapper.writeValueAsString(mapOf("projectIDs" to projectIDs))))
            .andExpect(status().isOk)
    }

    private fun requiredValues(): Map<UUID, String> = data(admin, "/api/v1/workspace/properties")
        .filter { it.get("isRequired").asBoolean() }
        .associate { UUID.fromString(it.get("propertyConfigurationID").asText()) to it.get("defaultValue").asText() }

    private fun body(result: org.springframework.test.web.servlet.ResultActions): JsonNode =
        objectMapper.readTree(result.andExpect(status().isOk).andReturn().response.contentAsString).get("data")

    private fun data(mockMvc: MockMvc, url: String): JsonNode {
        val result = mockMvc.perform(get(url)).andExpect(status().isOk).andReturn()
        return objectMapper.readTree(result.response.contentAsString).get("data")
    }
}
