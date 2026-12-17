package com.sparkytc.sparkytcservice.services

import com.sparkytc.sparkytcservice.auth.CurrentUser
import com.sparkytc.sparkytcservice.dto.auth.UserRole
import com.sparkytc.sparkytcservice.models.User
import com.sparkytc.sparkytcservice.models.WorkspaceProject
import com.sparkytc.sparkytcservice.repositories.ProjectMemberRepository
import com.sparkytc.sparkytcservice.repositories.UserRepository
import org.springframework.stereotype.Service

/**
 * Decides which projects the current user can see. Admins see every project, testers only the
 * projects an admin assigned to them.
 */
@Service
class ProjectAccessService(
    private val projectMemberRepository: ProjectMemberRepository,
    private val userRepository: UserRepository,
) {
    /** Active users that can see the project: every admin plus the testers assigned to it. */
    fun projectUsers(project: WorkspaceProject): List<User> {
        return userRepository.findAllByOrderByUsernameAsc().filter { it.isActive && canAccess(it, project) }
    }

    fun canAccess(user: User?, project: WorkspaceProject): Boolean {
        if (user == null) return false
        if (user.role == UserRole.ADMIN) return true
        return projectMemberRepository.existsByProjectAndUser(project, user)
    }

    /**
     * Throws the same error as a missing project, so testers can't tell which projects exist
     * outside of the ones assigned to them.
     */
    fun requireAccess(project: WorkspaceProject) {
        require(canAccess(CurrentUser.get(), project)) { "No project found" }
    }

    /** Whether they may create, edit and delete test cases, sections and shared steps in the project. */
    fun canEditTestCases(user: User?, project: WorkspaceProject): Boolean {
        if (user == null) return false
        if (user.role == UserRole.ADMIN) return true
        return projectMemberRepository.findByProjectAndUser(project, user)?.canEditTestCases == true
    }

    fun requireEditTestCases(project: WorkspaceProject) {
        if (!canEditTestCases(CurrentUser.get(), project)) throw ForbiddenException("You can't create, edit or delete test cases in this project.")
    }

    fun accessibleProjects(user: User?, projects: List<WorkspaceProject>): List<WorkspaceProject> {
        if (user == null) return emptyList()
        if (user.role == UserRole.ADMIN) return projects
        val projectIDs = projectMemberRepository.findAllByUser(user).map { it.project.id }.toSet()
        return projects.filter { it.id in projectIDs }
    }
}
