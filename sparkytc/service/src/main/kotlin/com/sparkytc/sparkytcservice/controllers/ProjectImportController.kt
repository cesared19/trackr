package com.sparkytc.sparkytcservice.controllers

import com.sparkytc.sparkytcservice.dto.DataResponse
import com.sparkytc.sparkytcservice.services.ImportConnectDTO
import com.sparkytc.sparkytcservice.services.ImportStartDTO
import com.sparkytc.sparkytcservice.services.ProjectImportService
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.PathVariable
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController

/** Copying a project from another SparkyTC server into this one (ProjectImportService), by people who edit its test cases. */
@RestController
@RequestMapping("/api/v1/workspace/projects/{projectShortCode}/import")
class ProjectImportController(private val projectImportService: ProjectImportService) {
    @PostMapping("/connect")
    fun connect(@PathVariable projectShortCode: String, @RequestBody request: ImportConnectDTO): ResponseEntity<Any> =
        ResponseEntity.ok(DataResponse(data = projectImportService.connect(projectShortCode, request)))

    @PostMapping
    fun start(@PathVariable projectShortCode: String, @RequestBody request: ImportStartDTO): ResponseEntity<Any> =
        ResponseEntity.ok(DataResponse(data = projectImportService.start(projectShortCode, request)))

    @GetMapping
    fun status(@PathVariable projectShortCode: String): ResponseEntity<Any> =
        ResponseEntity.ok(DataResponse(data = projectImportService.status(projectShortCode)))
}
