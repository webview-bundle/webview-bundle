package dev.wvb.playground.android

import android.annotation.SuppressLint
import android.app.Activity
import android.os.Bundle
import android.util.Log
import android.webkit.WebView
import android.widget.FrameLayout
import dev.wvb.WebviewBundle
import dev.wvb.WebviewBundleConfig
import dev.wvb.WebviewBundleProtocol
import dev.wvb.WebviewBundleRemoteConfig
import dev.wvb.WebviewBundleUpdaterConfig
import org.json.JSONObject

class MainActivity : Activity() {
    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WebView.setWebContentsDebuggingEnabled(true)

        val webView = WebView(this)
        webView.settings.javaScriptEnabled = true
        setContentView(FrameLayout(this).apply {
            fitsSystemWindows = true
            addView(webView)
        })

        val remote = assets.open("remote.json").bufferedReader().use { JSONObject(it.readText()) }
        val wvb = WebviewBundle.getInstance(
            this,
            WebviewBundleConfig(
                protocols = listOf(WebviewBundleProtocol.bundle()),
                updater = WebviewBundleUpdaterConfig(
                    remote = WebviewBundleRemoteConfig(baseUrl = remote.getString("baseUrl")),
                ),
                onError = { Log.e("WvbPlayground", "webview bundle error", it) },
            ),
        )
        wvb.install(webView)
        webView.loadUrl("https://basic.wvb/")
    }
}
