plugins {
    kotlin("jvm")
    application
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

dependencies {
    implementation(project(":core"))
    implementation("org.json:json:20240303")
    implementation("org.xerial:sqlite-jdbc:3.45.3.0")
    // **اختبار التكافؤ** (الحفظ التدريجي = الحساب الكامل) على الـJVM، من غير أندرويد.
    testImplementation("junit:junit:4.13.2")
}

application {
    mainClass.set("com.almandoub.nativeapp.HarnessKt")
    applicationDefaultJvmArgs = listOf("-Xmx700m")
}
