package dev.wvb.android.testapp

import android.app.Activity
import android.os.Bundle
import android.util.Log
import android.webkit.WebView
import android.widget.FrameLayout
import dev.wvb.WebviewBundle
import dev.wvb.WebviewBundleConfig
import dev.wvb.WebviewBundleProtocol

class MainActivity: Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WebView.setWebContentsDebuggingEnabled(true)

        val webView = WebView(this)
        webView.settings.javaScriptEnabled = true
        setContentView(FrameLayout(this).apply {
            fitsSystemWindows = true
            addView(webView)
        })

        val wvb = WebviewBundle.getInstance(
            this,
            WebviewBundleConfig(
                protocols = listOf(WebviewBundleProtocol.bundle()),
                onError = {
                    Log.e("TestApp", "webview bundle error", it)
                },
            )
        )
        wvb.install(webView)
        webView.loadUrl("http://testapp.wvb")
    }
}
