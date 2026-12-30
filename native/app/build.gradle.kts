plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.almandoub.nativeapp"
    compileSdk = 34

    defaultConfig {
        applicationId = "com.almandoub.nativeapp"
        minSdk = 26
        targetSdk = 34
        versionCode = 21
        versionName = "1.0.11"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // المفتاح الحقيقي للنسخة الـnative خطوة لوحدها؛ البناء التجريبي بمفتاح debug.
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
        unitTests.all { it.maxHeapSize = "800m" }
    }
}

dependencies {
    implementation("org.jetbrains.kotlin:kotlin-stdlib:1.9.24")
    implementation(project(":core"))

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.robolectric:robolectric:4.12.2")
}
