package com.sparkytc.sparkytcservice.controllers

import com.sparkytc.sparkytcservice.dto.DataResponse
import com.sparkytc.sparkytcservice.dto.ErrorResponse
import com.sparkytc.sparkytcservice.dto.auth.TrackrLoginDTO
import com.sparkytc.sparkytcservice.services.AuthService
import org.springframework.beans.factory.annotation.Value
import org.springframework.http.HttpStatus
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.PostMapping
import org.springframework.web.bind.annotation.RequestBody
import org.springframework.web.bind.annotation.RequestHeader
import org.springframework.web.bind.annotation.RequestMapping
import org.springframework.web.bind.annotation.RestController
import java.security.MessageDigest

/**
 * SparkyTC inside Trackr: Trackr's web client service signs in the people Trackr has signed in, with the secret both
 * share (TRACKR_SSO_SECRET). Off while the secret is empty. Only reachable from the same machine (Trackr starts the
 * backend on 127.0.0.1), and the client service doesn't forward /api/trackr.
 */
@RestController
@RequestMapping("/api/trackr/v1")
class TrackrController(
    private val authService: AuthService,
    @Value("\${sparkytc.trackr.sso-secret:}") private val secret: String,
) {
    @PostMapping("/session")
    fun session(
        @RequestHeader("X-Trackr-Secret", required = false) given: String?,
        @RequestBody request: TrackrLoginDTO,
    ): ResponseEntity<Any> {
        if (secret.isBlank()) {
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).body(ErrorResponse(error = "Unavailable", message = "Trackr sign-in is off: set TRACKR_SSO_SECRET"))
        }
        if (given == null || !MessageDigest.isEqual(given.toByteArray(), secret.toByteArray())) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(ErrorResponse(error = "Unauthorized", message = "Wrong Trackr secret"))
        }
        return ResponseEntity.ok(DataResponse(data = authService.trackrLogin(request)))
    }

    /** Someone Trackr deactivated or deleted: their account here is deactivated too and their sessions end. */
    @PostMapping("/deactivate")
    fun deactivate(
        @RequestHeader("X-Trackr-Secret", required = false) given: String?,
        @RequestBody request: TrackrDeactivateDTO,
    ): ResponseEntity<Any> {
        if (secret.isBlank() || given == null || !MessageDigest.isEqual(given.toByteArray(), secret.toByteArray())) {
            return ResponseEntity.status(HttpStatus.UNAUTHORIZED).body(ErrorResponse(error = "Unauthorized", message = "Wrong Trackr secret"))
        }
        return ResponseEntity.ok(DataResponse(data = mapOf("deactivated" to authService.trackrDeactivate(request.accountId))))
    }
}

data class TrackrDeactivateDTO(val accountId: String = "")
