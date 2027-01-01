plugins {
    kotlin("jvm")
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

dependencies {
    // على أندرويد org.json جزء من النظام؛ في الـJVM بييجي من maven.
    compileOnly("org.json:json:20240303")
    // اختبارات الـJVM: الحساب والقالب وQR على SQLite حقيقي بنفس كود التليفون.
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
    testImplementation("org.xerial:sqlite-jdbc:3.45.3.0")
}
