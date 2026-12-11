package com.sparkytc.sparkytcservice.dto.auth

/** Someone signed in to Trackr (SparkyTC inside Trackr): their Trackr account id, email, name and whether they're an admin. */
data class TrackrLoginDTO(
    val accountId: String,
    val email: String = "",
    val name: String = "",
    val admin: Boolean = false,
)
