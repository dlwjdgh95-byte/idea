import java.util.Properties

plugins { id("com.android.application") }

// The signing key stays outside the repository; see README.md.
val signing = Properties().apply {
    System.getenv("DOCBOX_SIGNING")?.let { path -> file(path).inputStream().use { load(it) } }
}

android {
    namespace = "com.docbox.vault"
    compileSdk = 36
    defaultConfig {
        applicationId = "com.docbox.vault"
        minSdk = 33
        targetSdk = 36
        versionCode = 4
        versionName = "1.3"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }
    signingConfigs {
        if (signing.isNotEmpty()) create("own") {
            storeFile = file(signing.getProperty("storeFile"))
            storePassword = signing.getProperty("storePassword")
            keyAlias = signing.getProperty("keyAlias")
            keyPassword = signing.getProperty("keyPassword")
        }
    }
    buildTypes {
        // The reader of letters is native code. Phones need one kind of it, the emulator another.
        release { signingConfig = signingConfigs.findByName("own"); ndk { abiFilters += "arm64-v8a" } }
        debug { ndk { abiFilters += listOf("arm64-v8a", "x86_64") } }
    }
    // Packed small, because the file is handed over by hand and not by a store.
    packaging { jniLibs.useLegacyPackaging = true; dex.useLegacyPackaging = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    testOptions { unitTests.isIncludeAndroidResources = true }
}

dependencies {
    // Reads letters on the phone itself. Its models are inside the app, and the manifest takes away its way out.
    implementation("com.google.mlkit:text-recognition-korean:16.0.1")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.18.1")
    testImplementation("androidx.test:core:1.7.0")
    androidTestImplementation("androidx.test:runner:1.7.0")
}
