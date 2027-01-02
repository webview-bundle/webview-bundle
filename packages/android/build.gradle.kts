// Loads the plugins shared by the modules once, for the whole build.
plugins {
    alias(libs.plugins.android.application) apply false
    alias(libs.plugins.android.library) apply false
    // AGP compiles Kotlin by itself. This only sets the Kotlin version it uses.
    alias(libs.plugins.kotlin.android) apply false
}
