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

    // **اختبارات النسخة الاحتياطية**: بتشتغل على الـJVM بقاعدة SQLite حقيقية على القرص،
    // بنفس `BackupStore` اللي في الـAPK — مش محاكاة.
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
    testImplementation("org.xerial:sqlite-jdbc:3.45.3.0")
}

tasks.test {
    // نفس سقف الذاكرة اللي التطبيق بيتقاس عليه (٨٠٠ ميجا): لو الاختبار محتاج أكتر من كده
    // يبقى النسخة نفسها مش هتشتغل على تليفون.
    maxHeapSize = "800m"
    testLogging {
        showStandardStreams = true
    }
}
