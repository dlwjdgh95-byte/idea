package com.docbox.vault

import android.app.Activity
import android.os.Bundle

/** The file picker of another app opens this when the box is locked. */
class UnlockActivity : Activity() {
    private var asked = false

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        asked = state != null
    }

    override fun onResume() {
        super.onResume()
        if (asked) return
        asked = true
        Session.ask(this) { ok ->
            if (ok) {
                Session.unlockFor(Session.FOR_PICKER)
                setResult(RESULT_OK)
            }
            finish()
        }
    }

    override fun onDestroy() {
        if (isFinishing) Session.stopAsking()
        super.onDestroy()
    }
}
