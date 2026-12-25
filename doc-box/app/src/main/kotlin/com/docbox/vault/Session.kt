package com.docbox.vault

import android.app.Activity
import android.app.KeyguardManager
import android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK
import android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import android.hardware.biometrics.BiometricPrompt
import android.os.CancellationSignal
import android.os.SystemClock

/** Whether the box is open right now. A new process always starts locked. */
object Session {
    const val AWAY = 60_000L
    const val AWAY_PICKING = 10 * 60_000L
    const val FOR_PICKER = 2 * 60_000L

    @Volatile private var until = 0L

    val open: Boolean get() = SystemClock.elapsedRealtime() < until

    fun unlock() { until = Long.MAX_VALUE }
    fun unlockFor(ms: Long) { until = maxOf(until, SystemClock.elapsedRealtime() + ms) }
    fun lock() { until = 0 }

    /** The app went out of sight: stay open for a moment, so that pasting and coming back is easy. */
    fun leave(ms: Long) { if (open) until = SystemClock.elapsedRealtime() + ms }

    private var asking: CancellationSignal? = null

    /** Asks for a fingerprint, a face or the phone's own PIN. A phone with no screen lock has nothing to ask. */
    fun ask(a: Activity, done: (Boolean) -> Unit) {
        if (asking != null) return
        if (!a.getSystemService(KeyguardManager::class.java).isDeviceSecure) return done(true)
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

    fun stopAsking() { asking?.cancel(); asking = null }
}
