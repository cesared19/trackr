package com.sparkytc.sparkytcservice.services

import com.sparkytc.sparkytcservice.dto.auth.*
import com.sparkytc.sparkytcservice.models.ProjectMember
import com.sparkytc.sparkytcservice.models.User
import com.sparkytc.sparkytcservice.models.UserProjectOrder
import com.sparkytc.sparkytcservice.models.UserSession
import com.sparkytc.sparkytcservice.repositories.ProjectMemberRepository
import com.sparkytc.sparkytcservice.repositories.UserProjectOrderRepository
import com.sparkytc.sparkytcservice.repositories.UserRepository
import com.sparkytc.sparkytcservice.repositories.UserSessionRepository
import com.sparkytc.sparkytcservice.repositories.WorkspaceProjectRepository
import jakarta.transaction.Transactional
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder
import org.springframework.stereotype.Service
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.*

class AuthenticationException(message: String) : RuntimeException(message)

/** Signed in, but not allowed to do this. */
class ForbiddenException(message: String) : RuntimeException(message)

@Service
class AuthService(
    private val userRepository: UserRepository,
    private val userSessionRepository: UserSessionRepository,
    private val projectRepository: WorkspaceProjectRepository,
    private val projectMemberRepository: ProjectMemberRepository,
    private val projectAccessService: ProjectAccessService,
    private val userProjectOrderRepository: UserProjectOrderRepository,
    private val jiraService: JiraService,
) {
    private val passwordEncoder = BCryptPasswordEncoder()
    private val secureRandom = SecureRandom()

    // compared against when the username doesn't exist, so failed logins take the same time either way
    private val unknownUserHash = passwordEncoder.encode(UUID.randomUUID().toString())

    @Transactional
    fun login(request: LoginDTO): LoginResponseDTO {
        val user = userRepository.findByUsernameIgnoreCase(request.username.trim())
        val passwordMatches = passwordEncoder.matches(request.password, user?.passwordHash ?: unknownUserHash)
        if (user == null || !passwordMatches || !user.isActive) {
            throw AuthenticationException("Invalid username or password")
        }

        return issueSession(user)
    }

    private fun issueSession(user: User): LoginResponseDTO {
        userSessionRepository.deleteExpired(Date())

        val tokenBytes = ByteArray(32).also { secureRandom.nextBytes(it) }
        val token = Base64.getUrlEncoder().withoutPadding().encodeToString(tokenBytes)
        val expiresAt = Date(System.currentTimeMillis() + SESSION_DURATION_MILLIS)
        userSessionRepository.save(UserSession(tokenHash = hash(token), user = user, expiresAt = expiresAt))

        return LoginResponseDTO(token, expiresAt, user.toDTO())
    }

    /**
     * Signs in someone Trackr has already signed in (SparkyTC inside Trackr). Their SparkyTC account is the one linked to
     * their Trackr account; the first time, an existing account with their email's name (e.g. "ada" for ada@example.com,
     * as copied from a SparkyTC server) is linked, or a new one is made. Trackr admins are SparkyTC admins; issues they
     * report in Trackr's Jira API are reported as them.
     */
    @Transactional
    fun trackrLogin(request: TrackrLoginDTO): LoginResponseDTO {
        val accountID = request.accountId.trim()
        require(accountID.isNotEmpty()) { "accountId is required" }
        val name = request.name.trim().ifEmpty { request.email.substringBefore('@') }
        val localPart = request.email.substringBefore('@').replace(Regex("[^A-Za-z0-9._-]"), "")
        val user = userRepository.findByTrackrAccountID(accountID)
            ?: localPart.takeIf { it.length >= 3 }?.let { userRepository.findByUsernameIgnoreCase(it) }?.takeIf { it.trackrAccountID == null }
            ?: userRepository.save(
                User(
                    username = freeUsername(localPart),
                    displayName = name,
                    passwordHash = passwordEncoder.encode(UUID.randomUUID().toString()),
                    role = if (request.admin) UserRole.ADMIN else UserRole.TESTER,
                ),
            )
        user.trackrAccountID = accountID
        user.displayName = name
        user.isActive = true
        if (request.admin) user.role = UserRole.ADMIN
        if (user.jiraAccountID == null) {
            user.jiraAccountID = accountID
            user.jiraDisplayName = name
        }
        userRepository.save(user)
        // inside Trackr, its project permissions decide which projects they open and whether they edit test cases
        request.projects?.let { access ->
            projectMemberRepository.deleteAllByUser(user)
            projectMemberRepository.flush()
            access.distinctBy { it.code.uppercase() }.forEach { a ->
                projectRepository.findByProjectShortCode(a.code.uppercase())?.let {
                    projectMemberRepository.save(ProjectMember(project = it, user = user, canEditTestCases = a.canEditTestCases))
                }
            }
        }
        return issueSession(user)
    }

    /** Deactivates the account linked to a Trackr account, ending its sessions; false when there's none. */
    @Transactional
    fun trackrDeactivate(accountID: String): Boolean {
        val user = userRepository.findByTrackrAccountID(accountID.trim()) ?: return false
        user.isActive = false
        userRepository.save(user)
        userSessionRepository.deleteAllByUser(user)
        return true
    }

    private fun freeUsername(wanted: String): String {
        val base = wanted.take(46).padEnd(3, '_')
        if (userRepository.findByUsernameIgnoreCase(base) == null) return base
        var n = 2
        while (userRepository.findByUsernameIgnoreCase("$base$n") != null) n++
        return "$base$n"
    }

    @Transactional
    fun logout(token: String) {
        userSessionRepository.deleteByTokenHash(hash(token))
    }

    /** Returns the active user that owns the session token, or null when the token is unknown or expired. */
    @Transactional
    fun authenticate(token: String): User? {
        val session = userSessionRepository.findByTokenHash(hash(token)) ?: return null
        if (session.expiresAt.before(Date()) || !session.user.isActive) {
            userSessionRepository.delete(session)
            return null
        }
        return session.user
    }

    @Transactional
    fun changePassword(user: User, request: ChangePasswordDTO) {
        if (!passwordEncoder.matches(request.currentPassword, user.passwordHash)) {
            throw IllegalArgumentException("Current password is incorrect")
        }
        validatePassword(request.newPassword)

        user.passwordHash = passwordEncoder.encode(request.newPassword)
        userRepository.save(user)
    }

    /** The user's profile and preferences, reloaded so lazy relations can be read. */
    @Transactional
    fun describe(user: User): UserDTO {
        val reloaded = userRepository.findById(user.id).orElseThrow()
        // a default project the user lost access to is ignored
        val defaultProject = reloaded.defaultProject?.takeIf { projectAccessService.canAccess(reloaded, it) }
        return reloaded.toDTO().copy(
            defaultProjectShortCode = defaultProject?.projectShortCode,
            projectOrder = projectOrderOf(reloaded),
        )
    }

    /** The projects the user placed in their list, in order. Ones they can no longer see are left out. */
    private fun projectOrderOf(user: User): List<String> {
        val positions = userProjectOrderRepository.findAllByUserIDOrderByPositionAsc(user.id)
        if (positions.isEmpty()) return emptyList()
        val projects = projectRepository.findAllById(positions.map { it.projectID }).associateBy { it.id }
        val accessible = projectAccessService.accessibleProjects(user, projects.values.toList()).map { it.id }.toSet()
        return positions.mapNotNull { projects[it.projectID]?.takeIf { project -> project.id in accessible }?.projectShortCode }
    }

    /** Saves the order the user wants for their project list, replacing the one before. An empty list goes back to title order. */
    @Transactional
    fun updateProjectOrder(user: User, request: UpdateProjectOrderDTO) {
        // two saves at once (quick clicks on the arrows) would both insert the same rows, so they take turns
        val reloaded = userRepository.findByIDForUpdate(user.id) ?: throw NoSuchElementException("No user found")
        val shortCodes = request.projectShortCodes
        require(shortCodes.size == shortCodes.toSet().size) { "A project can only be listed once" }
        val projects = shortCodes.map { shortCode ->
            val project = projectRepository.findByProjectShortCode(shortCode)
            require(project != null && projectAccessService.canAccess(reloaded, project)) { "No project found" }
            project
        }
        userProjectOrderRepository.deleteAllByUserID(reloaded.id)
        // Hibernate runs inserts before deletes, which would collide with the rows being replaced
        userProjectOrderRepository.flush()
        userProjectOrderRepository.saveAll(projects.mapIndexed { index, project ->
            UserProjectOrder(userID = reloaded.id, projectID = project.id, position = index)
        })
    }

    @Transactional
    fun updateTheme(user: User, request: UpdateThemeDTO) {
        val reloaded = userRepository.findById(user.id).orElseThrow()
        reloaded.theme = request.theme
        userRepository.save(reloaded)
    }

    @Transactional
    fun updateNotificationPreferences(user: User, request: UpdateNotificationPreferencesDTO) {
        val reloaded = userRepository.findById(user.id).orElseThrow()
        reloaded.notifyTestRunAssigned = request.testRunAssigned
        reloaded.notifyTestRunCompleted = request.testRunCompleted
        request.external?.let { reloaded.notifyExternal = it }
        userRepository.save(reloaded)
    }

    @Transactional
    fun updateDefaultProject(user: User, request: UpdateDefaultProjectDTO) {
        val reloaded = userRepository.findById(user.id).orElseThrow()
        val shortCode = request.projectShortCode
        if (shortCode == null) {
            reloaded.defaultProject = null
        } else {
            val project = projectRepository.findByProjectShortCode(shortCode)
            require(project != null && projectAccessService.canAccess(reloaded, project)) { "No project found" }
            reloaded.defaultProject = project
        }
        userRepository.save(reloaded)
    }

    @Transactional
    fun retrieveUsers(): List<UserDTO> {
        return userRepository.findAllByOrderByUsernameAsc().map { user ->
            val projectIDs = if (user.role == UserRole.TESTER) {
                projectMemberRepository.findAllByUser(user).map { it.project.externalID }
            } else {
                null
            }
            user.toDTO(projectIDs)
        }
    }

    @Transactional
    fun updateUserProjects(userID: UUID, request: UpdateUserProjectsDTO): UserDTO {
        val user = userRepository.findByExternalID(userID)
        requireNotNull(user) { "No user found with id $userID" }

        val projects = request.projectIDs.distinct().map { projectID ->
            requireNotNull(projectRepository.findByExternalID(projectID)) { "No project found with id $projectID" }
        }

        projectMemberRepository.deleteAllByUser(user)
        projectMemberRepository.flush()
        projects.forEach { projectMemberRepository.save(ProjectMember(project = it, user = user)) }

        return user.toDTO(projects.map { it.externalID })
    }

    @Transactional
    fun createUser(request: CreateUserDTO): UserDTO {
        val username = request.username.trim()
        require(username.matches(USERNAME_PATTERN)) { "Username must be 3-50 characters: letters, numbers, dots, dashes or underscores" }
        require(userRepository.findByUsernameIgnoreCase(username) == null) { "Username $username is already taken" }
        require(request.displayName.isNotBlank()) { "Display name is required" }
        validatePassword(request.password)

        val user = User(
            username = username,
            displayName = request.displayName.trim(),
            passwordHash = passwordEncoder.encode(request.password),
            role = request.role,
        )
        userRepository.save(user)
        return user.toDTO()
    }

    @Transactional
    fun updateUser(actor: User, userID: UUID, request: UpdateUserDTO): UserDTO {
        val user = userRepository.findByExternalID(userID)
        requireNotNull(user) { "No user found with id $userID" }
        require(!user.isSuperAdmin || user.id == actor.id) { "Only the super admin can change the super admin account" }
        require(request.password.isNullOrEmpty() || actor.isSuperAdmin) { "Only the super admin can reset passwords" }
        require(request.displayName.isNotBlank()) { "Display name is required" }

        val losesAdmin = user.role == UserRole.ADMIN && user.isActive && (request.role != UserRole.ADMIN || !request.isActive)
        if (losesAdmin) {
            require(user.id != actor.id) { "You can't remove your own admin access or deactivate yourself" }
            require(userRepository.countByRoleAndIsActiveTrue(UserRole.ADMIN) > 1) { "There must be at least one active admin" }
        }

        user.displayName = request.displayName.trim()
        user.role = request.role
        user.isActive = request.isActive
        if (!request.password.isNullOrEmpty()) {
            validatePassword(request.password)
            user.passwordHash = passwordEncoder.encode(request.password)
        }
        userRepository.save(user)

        // sign the user out everywhere when they are deactivated or their password is reset
        if (!user.isActive || !request.password.isNullOrEmpty()) {
            userSessionRepository.deleteAllByUser(user)
        }

        return user.toDTO()
    }

    /** Links the Jira user the user's issues are reported as, or unlinks it when accountID is null. */
    @Transactional
    fun updateJiraUser(actor: User, userID: UUID, request: UpdateJiraUserDTO): UserDTO {
        val user = userRepository.findByExternalID(userID)
        requireNotNull(user) { "No user found with id $userID" }
        require(!user.isSuperAdmin || user.id == actor.id) { "Only the super admin can change the super admin account" }

        val accountID = request.accountID?.trim()?.takeIf { it.isNotEmpty() }
        if (accountID == null) {
            user.jiraAccountID = null
            user.jiraDisplayName = null
        } else {
            val jiraUser = jiraService.retrieveUser(accountID)
            user.jiraAccountID = jiraUser.accountID
            user.jiraDisplayName = jiraUser.displayName
        }
        userRepository.save(user)
        return user.toDTO()
    }

    /**
     * Makes the ADMIN_USERNAME account the super admin, creating it when it doesn't exist yet. The password is
     * only used to create the account, or to reset it when resetPassword is set.
     */
    @Transactional
    fun bootstrapSuperAdmin(username: String, password: String, resetPassword: Boolean): SuperAdminBootstrapResult {
        var user = userRepository.findByUsernameIgnoreCase(username.trim())
        val result = when {
            user == null -> {
                require(password.isNotBlank()) { "ADMIN_PASSWORD is required to create the super admin account" }
                createUser(CreateUserDTO(username = username, displayName = username.trim(), role = UserRole.ADMIN, password = password))
                user = userRepository.findByUsernameIgnoreCase(username.trim())!!
                SuperAdminBootstrapResult.CREATED
            }
            resetPassword && password.isNotBlank() -> {
                validatePassword(password)
                user.passwordHash = passwordEncoder.encode(password)
                userSessionRepository.deleteAllByUser(user)
                SuperAdminBootstrapResult.PASSWORD_RESET
            }
            else -> SuperAdminBootstrapResult.UNCHANGED
        }

        // there is only one super admin, it moves when ADMIN_USERNAME changes
        userRepository.findByIsSuperAdminTrue()?.takeIf { it.id != user.id }?.let {
            it.isSuperAdmin = false
            userRepository.saveAndFlush(it)
        }
        user.isSuperAdmin = true
        user.role = UserRole.ADMIN
        user.isActive = true
        userRepository.save(user)
        return result
    }

    fun hasUsers(): Boolean = userRepository.count() > 0

    private fun validatePassword(password: String) {
        require(password.length >= MINIMUM_PASSWORD_LENGTH) { "Password must be at least $MINIMUM_PASSWORD_LENGTH characters" }
    }

    private fun hash(token: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(token.toByteArray())
        return digest.joinToString("") { "%02x".format(it) }
    }

    companion object {
        const val MINIMUM_PASSWORD_LENGTH = 8
        const val SESSION_DURATION_MILLIS = 7L * 24 * 60 * 60 * 1000
        private val USERNAME_PATTERN = Regex("^[A-Za-z0-9._-]{3,50}$")
    }
}

enum class SuperAdminBootstrapResult {
    CREATED,
    PASSWORD_RESET,
    UNCHANGED
}
