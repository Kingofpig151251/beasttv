package com.beasttv.tv

import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.KeyEvent
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient

/**
 * Minimal Android TV wrapper around the Beast TV web app.
 *
 * - Fullscreen landscape, screen kept on
 * - JavaScript + DOM Storage + autoplay without user gesture
 * - Loads BuildConfig.BEASTTV_URL with ?tv=1 appended
 * - Remote Back is translated to an Escape keydown for the web app; if the page
 *   does not handle it, the activity finishes.
 */
class MainActivity : Activity() {

    private lateinit var webView: WebView

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Keep the screen awake while the web app is open.
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        enterImmersiveMode()

        webView = WebView(this).apply {
            setBackgroundColor(Color.BLACK)
            settings.apply {
                javaScriptEnabled = true
                domStorageEnabled = true
                mediaPlaybackRequiresUserGesture = false
                loadWithOverviewMode = true
                useWideViewPort = true
                cacheMode = WebSettings.LOAD_DEFAULT
            }
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    val uri = request.url
                    val scheme = uri.scheme?.lowercase()
                    if (scheme != "http" && scheme != "https") {
                        // Block non-web schemes (intent:, file:, javascript:, etc.).
                        return true
                    }
                    if (!request.isForMainFrame) {
                        // Leave subframe/iframe loads (e.g. embeds) to the WebView.
                        return false
                    }
                    val host = uri.host?.lowercase()
                    if (host != null && host == allowedHost) {
                        // Same host as the configured app URL: keep in the WebView.
                        return false
                    }
                    // External http/https link: open in the system browser.
                    return openExternalBrowser(uri)
                }
            }
            webChromeClient = WebChromeClient()
            if (BuildConfig.DEBUG) {
                WebView.setWebContentsDebuggingEnabled(true)
            }
        }

        setContentView(webView)

        if (savedInstanceState == null || webView.restoreState(savedInstanceState) == null) {
            webView.loadUrl(startUrl())
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    private val allowedHost: String? by lazy {
        Uri.parse(configuredBaseUrl()).host?.lowercase()
    }

    private fun configuredBaseUrl(): String =
        BuildConfig.BEASTTV_URL.ifBlank { DEFAULT_URL }

    private fun openExternalBrowser(uri: Uri): Boolean {
        return try {
            startActivity(Intent(Intent.ACTION_VIEW, uri))
            true // Consume the URL here so the WebView does not also load it.
        } catch (_: ActivityNotFoundException) {
            true // No browser available; keep the WebView on the current page.
        }
    }

    /** Build the start URL from BuildConfig.BEASTTV_URL and ensure tv=1 is present. */
    private fun startUrl(): String {
        val base = configuredBaseUrl()
        val uri = Uri.parse(base)
        val builder = uri.buildUpon()
        if (uri.getQueryParameter("tv") == null) {
            builder.appendQueryParameter("tv", "1")
        }
        return builder.build().toString()
    }

    @Suppress("DEPRECATION")
    private fun enterImmersiveMode() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false)
            window.insetsController?.let { controller ->
                controller.hide(
                    WindowInsets.Type.statusBars() or WindowInsets.Type.navigationBars()
                )
                controller.systemBarsBehavior =
                    WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        } else {
            window.decorView.systemUiVisibility = (
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                    or View.SYSTEM_UI_FLAG_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                    or View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    or View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                    or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                )
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            enterImmersiveMode()
        }
    }

    /** Intercept the remote's Back key before the WebView or system handles it. */
    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.keyCode == KeyEvent.KEYCODE_BACK) {
            if (event.action == KeyEvent.ACTION_UP && !event.isCanceled) {
                handleBackKey()
            }
            return true
        }
        return super.dispatchKeyEvent(event)
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        handleBackKey()
    }

    /**
     * Translate the TV remote Back key into an Escape keydown for the web app.
     *
     * The event is dispatched on document with bubbles=true so handlers on both
     * document (used by app.ts) and window receive it. If no handler calls
     * preventDefault(), dispatchEvent returns true and there is nothing left to
     * go back to, so the activity exits.
     */
    private fun handleBackKey() {
        webView.evaluateJavascript(DISPATCH_ESCAPE_JS) { result ->
            val handledByPage = result == "false"
            if (!handledByPage) {
                finish()
            }
        }
    }

    companion object {
        private const val DEFAULT_URL = "https://beasttv.vercel.app"

        private const val DISPATCH_ESCAPE_JS = """
            (() => {
              const event = new KeyboardEvent("keydown", {
                key: "Escape",
                code: "Escape",
                keyCode: 27,
                which: 27,
                bubbles: true,
                cancelable: true
              });
              return document.dispatchEvent(event);
            })()
        """
    }
}
