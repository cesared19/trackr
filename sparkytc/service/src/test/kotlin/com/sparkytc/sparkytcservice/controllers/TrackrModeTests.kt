package com.sparkytc.sparkytcservice.controllers

import com.fasterxml.jackson.databind.ObjectMapper
import com.sparkytc.sparkytcservice.auth.AdminBootstrap
import com.sparkytc.sparkytcservice.database.DatabaseMigrator
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.http.HttpHeaders
import org.springframework.http.MediaType
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post
import org.springframework.test.web.servlet.result.MockMvcResultMatchers.status
import org.springframework.web.context.WebApplicationContext
import org.testcontainers.containers.PostgreSQLContainer
import org.testcontainers.junit.jupiter.Container
import org.testcontainers.junit.jupiter.Testcontainers
import kotlin.test.assertEquals

/** SparkyTC inside Trackr: people sign in only through Trackr, and Trackr ends the sessions of people it deactivates. */
@SpringBootTest
@Testcontainers
class TrackrModeTests {

    companion object {
        private const val SECRET = "shared-with-trackr"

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
            registry.add("sparkytc.trackr.sso-secret") { SECRET }
        }
    }

    @Autowired private lateinit var databaseMigrator: DatabaseMigrator
    @Autowired private lateinit var adminBootstrap: AdminBootstrap
    @Autowired private lateinit var context: WebApplicationContext
    @Autowired private lateinit var objectMapper: ObjectMapper

    @BeforeEach
    fun beforeEach() {
        databaseMigrator.run()
        adminBootstrap.run()
    }

    @Test
    fun `passwords don't sign anyone in, not even an account with one`() {
        TestAuth.anonymousMockMvc(context).perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
            .content(objectMapper.writeValueAsString(mapOf("username" to TestAuth.ADMIN_USERNAME, "password" to TestAuth.ADMIN_PASSWORD))))
            .andExpect(status().isUnauthorized)
    }

    @Test
    fun `someone Trackr deactivates loses their sessions here`() {
        val anonymous = TestAuth.anonymousMockMvc(context)
        val session = anonymous.perform(post("/api/trackr/v1/session").header("X-Trackr-Secret", SECRET).contentType(MediaType.APPLICATION_JSON)
            .content(objectMapper.writeValueAsString(mapOf("accountId" to "77", "email" to "bo@x.io", "name" to "Bo"))))
            .andExpect(status().isOk).andReturn()
        val token = objectMapper.readTree(session.response.contentAsString).get("data").get("token").asText()
        anonymous.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, "Bearer $token")).andExpect(status().isOk)

        val deactivate = { secret: String ->
            anonymous.perform(post("/api/trackr/v1/deactivate").header("X-Trackr-Secret", secret).contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(mapOf("accountId" to "77"))))
        }
        deactivate("guessed").andExpect(status().isUnauthorized)
        val done = deactivate(SECRET).andExpect(status().isOk).andReturn()
        assertEquals(true, objectMapper.readTree(done.response.contentAsString).get("data").get("deactivated").asBoolean())
        anonymous.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, "Bearer $token")).andExpect(status().isUnauthorized)
    }
}
