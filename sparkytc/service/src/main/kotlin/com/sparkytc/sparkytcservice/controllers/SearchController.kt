package com.sparkytc.sparkytcservice.controllers

import com.sparkytc.sparkytcservice.auth.CurrentUser
import com.sparkytc.sparkytcservice.dto.DataResponse
import com.sparkytc.sparkytcservice.repositories.TestCaseRepository
import com.sparkytc.sparkytcservice.repositories.WorkspaceProjectRepository
import com.sparkytc.sparkytcservice.services.ProjectAccessService
import org.springframework.data.domain.PageRequest
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import org.springframework.transaction.annotation.Transactional

/** A found test case, for Trackr's search box. */
data class TestCaseHitDTO(
    val projectShortCode: String,
    val projectTitle: String,
    val testCaseNumber: Long,
    val title: String,
    val section: String?,
)

/**
 * Test cases whose title has the words (or whose number is the query), in the projects the signed-in user can see:
 * what Trackr's search box shows under Tests.
 */
@RestController
@RequestMapping("/api/v1/workspace/search")
class SearchController(
    private val testCaseRepository: TestCaseRepository,
    private val projectRepository: WorkspaceProjectRepository,
    private val projectAccessService: ProjectAccessService,
) {
    @GetMapping
    @Transactional(readOnly = true) // the hits read their project and section
    fun search(@RequestParam("query") query: String, @RequestParam(defaultValue = "10") limit: Int): ResponseEntity<Any> {
        val q = query.trim()
        if (q.length < 2) return ResponseEntity.ok(DataResponse(data = emptyList<TestCaseHitDTO>()))
        val projects = projectAccessService.accessibleProjects(CurrentUser.get(), projectRepository.findAllByOrderByTitleAsc())
        if (projects.isEmpty()) return ResponseEntity.ok(DataResponse(data = emptyList<TestCaseHitDTO>()))
        val number = q.substringAfterLast('-').toLongOrNull() ?: -1L
        val pattern = "%" + q.lowercase().replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        val hits = testCaseRepository.search(projects, pattern, number, PageRequest.of(0, limit.coerceIn(1, 50))).map {
            TestCaseHitDTO(it.project.projectShortCode, it.project.title, it.testCaseNumber, it.title, it.section?.name)
        }
        return ResponseEntity.ok(DataResponse(data = hits))
    }
}
