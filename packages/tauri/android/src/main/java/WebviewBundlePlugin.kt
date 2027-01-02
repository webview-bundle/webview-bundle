package dev.wvb.tauri

import android.app.Activity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.io.FileNotFoundException
import kotlin.concurrent.thread

@InvokeArg
class ReadAssetArgs {
    lateinit var path: String
}

@InvokeArg
class CopyAssetArgs {
    lateinit var path: String
    lateinit var dest: String
}

@TauriPlugin
class WebviewBundlePlugin(private val activity: Activity) : Plugin(activity) {
    @Command
    fun readAsset(invoke: Invoke) {
        val args = invoke.parseArgs(ReadAssetArgs::class.java)
        run(invoke, args.path) {
            val content = try {
                activity.assets.open(args.path).use { it.readBytes().toString(Charsets.UTF_8) }
            } catch (_: FileNotFoundException) {
                null
            }
            JSObject().apply { put("content", content) }
        }
    }

    @Command
    fun copyAsset(invoke: Invoke) {
        val args = invoke.parseArgs(CopyAssetArgs::class.java)
        run(invoke, args.path) {
            activity.assets.open(args.path).use { input ->
                File(args.dest).outputStream().use { input.copyTo(it) }
            }
            JSObject()
        }
    }

    private fun run(invoke: Invoke, path: String, block: () -> JSObject) {
        thread(name = "wvb-asset") {
            try {
                invoke.resolve(block())
            } catch (e: Exception) {
                invoke.reject("failed to read asset \"$path\": $e", e)
            }
        }
    }
}
