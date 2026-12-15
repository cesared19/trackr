package com.sparkytc.sparkytcservice.repositories

import com.sparkytc.sparkytcservice.models.PropertyConfiguration
import com.sparkytc.sparkytcservice.models.TestCase
import com.sparkytc.sparkytcservice.models.TestCaseSection
import com.sparkytc.sparkytcservice.models.WorkspaceProject
import jakarta.transaction.Transactional
import org.springframework.data.jpa.repository.JpaRepository
import org.springframework.data.jpa.repository.Query
import org.springframework.data.repository.query.Param
import org.springframework.data.domain.Pageable
import java.util.UUID

interface TestCaseRepository : JpaRepository<TestCase, Long> {
    fun findByProjectOrderByTestCaseNumberAsc(project: WorkspaceProject): List<TestCase>

    // the project's test cases, without the archived ones
    fun findByProjectAndIsArchivedFalseOrderByTestCaseNumberAsc(project: WorkspaceProject): List<TestCase>

    fun findTopByProjectOrderByTestCaseNumberDesc(project: WorkspaceProject): TestCase?

    fun findByExternalID(externalID: UUID): TestCase?

    fun findByProjectAndTestCaseNumber(project: WorkspaceProject, testCaseNumber: Long): TestCase?

    fun findAllBySection(section: TestCaseSection): List<TestCase>

    // what another app created with this reference; archived test cases free it
    fun findByProjectAndSourceRefAndIsArchivedFalse(project: WorkspaceProject, sourceRef: String): TestCase?

    // Trackr's search box: titles containing the words, or the exact number, in the given projects (not archived)
    @Query("select t from test_cases t where t.project in :projects and t.isArchived = false and (lower(t.title) like :pattern or t.testCaseNumber = :number) order by t.modifyDate desc")
    fun search(@Param("projects") projects: List<WorkspaceProject>, @Param("pattern") pattern: String, @Param("number") number: Long, pageable: Pageable): List<TestCase>
}
