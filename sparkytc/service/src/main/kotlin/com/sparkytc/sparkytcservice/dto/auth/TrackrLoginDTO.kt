package com.sparkytc.sparkytcservice.dto.auth

/** Someone signed in to Trackr (SparkyTC inside Trackr): their Trackr account id, email, name and whether they're an admin. */
data class TrackrLoginDTO(
    val accountId: String,
    val email: String = "",
    val name: String = "",
    val admin: Boolean = false,
    /** The Tests projects Trackr lets them open, by short code, and whether they may edit test cases there. Replaces their projects. */
    val projects: List<TrackrProjectAccessDTO>? = null,
)

data class TrackrProjectAccessDTO(val code: String, val canEditTestCases: Boolean = false)
