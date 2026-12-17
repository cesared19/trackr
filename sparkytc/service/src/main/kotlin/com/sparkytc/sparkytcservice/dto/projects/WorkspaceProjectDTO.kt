package com.sparkytc.sparkytcservice.dto.projects

import java.util.Date
import java.util.UUID

data class WorkspaceProjectDTO(
    val projectID: UUID,
    val creationDate: Date,
    val title: String,
    val projectShortCode: String,
    val description: String?,
    val jiraFailureMode: JiraFailureMode = JiraFailureMode.MANUAL,
    val jiraProjectKey: String? = null,
    val jiraIssueType: String? = null,
    val deviceMode: DeviceMode = DeviceMode.OFF,
    /** Whether the person asking may create, edit and delete its test cases (in the project list). */
    val canEditTestCases: Boolean = true,
)
