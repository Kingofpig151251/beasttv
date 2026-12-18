plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val defaultBeastTvUrl = "https://beasttv.vercel.app/tv"
val beastTvUrl = (project.findProperty("beasttvUrl") as String?)
    ?.trim()
    ?.takeIf { it.isNotEmpty() }
    ?: defaultBeastTvUrl
val escapedBeastTvUrl = beastTvUrl
    .replace("\\", "\\\\")
    .replace("\"", "\\\"")

android {
    namespace = "com.beasttv.tv"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.beasttv.tv"
        minSdk = 23
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"

        buildConfigField("String", "BEASTTV_URL", "\"$escapedBeastTvUrl\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        buildConfig = true
    }
}

dependencies {
    // Intentionally none: MainActivity uses only the Android framework (Activity + WebView).
}
