import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Clé de signature de publication (Google Play) : android/signature/keystore.properties, jamais diffusée
val signingProps = Properties().apply {
    val f = rootProject.file("signature/keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "com.example.centipedemap"
    compileSdk = 36

    defaultConfig {
        // Identifiant définitif sur Google Play : ne plus le changer après la première publication
        applicationId = "fr.rtkterrain.app"
        minSdk = 26
        targetSdk = 36
        versionCode = 19
        versionName = "1.3.10"
    }

    signingConfigs {
        if (signingProps.getProperty("storeFile") != null) {
            create("release") {
                storeFile = rootProject.file("signature/${signingProps.getProperty("storeFile")}")
                storePassword = signingProps.getProperty("storePassword")
                keyAlias = signingProps.getProperty("keyAlias")
                keyPassword = signingProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        // Version de test installable à côté de la version publiée
        getByName("debug") {
            applicationIdSuffix = ".debug"
            resValue("string", "app_name", "RTK Terrain (test)")
        }
        getByName("release") {
            resValue("string", "app_name", "RTK Terrain")
            isMinifyEnabled = false
            signingConfigs.findByName("release")?.let { signingConfig = it }
        }
    }

    // Réutilise l'interface web partagée avec la version Mac (assets/www/index.html)
    sourceSets {
        getByName("main") {
            assets.srcDirs("../../shared")
        }
    }

    buildFeatures { resValues = true }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    implementation("androidx.core:core-ktx:1.16.0")
    // Pilotes USB-série (CDC-ACM, FTDI, CP210x, CH34x, PL2303) pour les modules GNSS
    implementation("com.github.mik3y:usb-serial-for-android:3.8.1")
}
