package com.docbox.vault

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.SharedPreferences
import android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK
import android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import android.hardware.biometrics.BiometricPrompt
import android.os.CancellationSignal
import android.os.SystemClock

/**
 * Whether the box is open right now. The phone's own lock is enough for most people, so the box asks
 * nothing of its own unless that is turned on. Then a new process always starts locked.
 */
object Session {
    /** How long the box stays open after the app went out of sight. The person can change it. */
    @Volatile var away = 60_000L
    const val AWAY_PICKING = 10 * 60_000L
    const val FOR_PICKER = 2 * 60_000L

    @Volatile private var until = 0L
    @Volatile var locks = false
        private set
    @Volatile var noShots = false
        private set
    /** New photos of paper are laid flat and made white by themselves. */
    @Volatile var tidy = true
        private set

    fun settings(c: Context): SharedPreferences = c.getSharedPreferences("settings", Context.MODE_PRIVATE)

    /** Called when the process starts, whether the app or only its part in the file picker was opened. */
    fun load(c: Context) = settings(c).run {
        locks = getBoolean("lock", false)
        noShots = getBoolean("noShots", false)
        tidy = getBoolean("tidy", true)
        away = getLong("away", 60_000L)
    }

    val open: Boolean get() = !locks || SystemClock.elapsedRealtime() < until

    fun unlock() { until = Long.MAX_VALUE }
    fun unlockFor(ms: Long) { until = maxOf(until, SystemClock.elapsedRealtime() + ms) }
    fun lock() { if (locks) until = 0 }

    /** The app went out of sight: stay open for a moment, so that pasting and coming back is easy. */
    fun leave(ms: Long) { if (open) until = SystemClock.elapsedRealtime() + ms }

    private var asking: CancellationSignal? = null

    /** Asks for a fingerprint, a face or the phone's own PIN. A phone with no screen lock has nothing to ask. */
    fun ask(a: Activity, done: (Boolean) -> Unit) {
        if (asking != null) return
        if (!secure(a)) return done(true)
        val stop = CancellationSignal().also { asking = it }
        fun end(ok: Boolean) { if (asking === stop) asking = null; done(ok) }
        BiometricPrompt.Builder(a)
            .setTitle(a.getString(R.string.unlock_title))
            .setAllowedAuthenticators(BIOMETRIC_WEAK or DEVICE_CREDENTIAL)
            .setConfirmationRequired(false)
            .build()
            .authenticate(stop, a.mainExecutor, object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(r: BiometricPrompt.AuthenticationResult) = end(true)
                override fun onAuthenticationError(code: Int, text: CharSequence) = end(false)
            })
    }

    fun secure(a: Activity) = a.getSystemService(KeyguardManager::class.java).isDeviceSecure

    fun stopAsking() { asking?.cancel(); asking = null }
}
