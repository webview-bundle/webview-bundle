plugins {
    alias(libs.plugins.android.application)
}

android {
    namespace = "dev.wvb.playground.android"
    compileSdk {
        version = release(37)
    }

    defaultConfig {
        applicationId = "dev.wvb.playground.android"
        minSdk = 24
        targetSdk = 37
        versionCode = 1
        versionName = "1.0"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    buildTypes {
        release {
            optimization {
                enable = true
                packageScope = setOf("androidx.**", "kotlin.**", "kotlinx.**")
            }
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_11
        targetCompatibility = JavaVersion.VERSION_11
    }
    androidResources {
        noCompress += "wvb"
    }
}

// Built by `yarn workspace wvb-android run build`. It is not an included build, as Gradle does not
// allow a different AGP version in there.
val sdkAar = rootDir.resolve("../../../packages/android/lib/build/outputs/aar/lib-release.aar")

dependencies {
    implementation(files(sdkAar))
    // A local AAR does not bring its dependencies.
    implementation("net.java.dev.jna:jna:5.17.0@aar")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.10.2")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation(libs.androidx.appcompat)
    implementation(libs.androidx.core.ktx)
    implementation(libs.material)
    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(libs.androidx.junit)
}
