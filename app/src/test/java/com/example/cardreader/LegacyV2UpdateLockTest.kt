package com.example.cardreader

import com.example.cardreader.lan.GithubReleaseParser
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LegacyV2UpdateLockTest {

    @Test
    fun `isLegacyV2UpdateLocked locks all 2_x builds and keeps 3_x active`() {
        assertFalse(GithubReleaseParser.isLegacyV2UpdateLocked("1.0.23"))
        assertTrue(GithubReleaseParser.isLegacyV2UpdateLocked("2.0"))
        assertTrue(GithubReleaseParser.isLegacyV2UpdateLocked("2.0.0"))
        assertTrue(GithubReleaseParser.isLegacyV2UpdateLocked("v2.5.4"))
        assertTrue(GithubReleaseParser.isLegacyV2UpdateLocked("2.99.9"))
        assertFalse(GithubReleaseParser.isLegacyV2UpdateLocked("3.0.0"))
        assertFalse(GithubReleaseParser.isLegacyV2UpdateLocked("3.5.10"))
    }

    @Test
    fun `isNewerVersion always returns false on 2_x currentVersion and true on older 3_x`() {
        assertFalse(GithubReleaseParser.isNewerVersion("v3.5.10", "2.0"))
        assertFalse(GithubReleaseParser.isNewerVersion("v3.5.10", "2.0.0"))
        assertFalse(GithubReleaseParser.isNewerVersion("latest", "2.4.1"))
        assertTrue(GithubReleaseParser.isNewerVersion("v3.5.10", "3.5.9"))
    }
}
