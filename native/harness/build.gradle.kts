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

/**
 * **بوابة المقاسات** (قرار مينا: أي مقاس على مليون، وكل حركة بالكتير ثانية والرام تحت ٥٠ ميجا).
 *
 * بتشتغل على القواعد اللي بيبنيها المولّد في `MILLION_DIR` (افتراضي: build/million).
 * أي عملية تعدّي ١٠٠٠ مللي أو الرام تعدّي ٥٠ ميجا ⇒ البرنامج بيخرج بكود ١ ⇒ البناء يفشل.
 *
 * توليد القواعد مرة واحدة:
 *   ./gradlew :harness:millionGenerate -PmillionDir=/tmp/million
 */
val millionDir = (findProperty("millionDir") as String?) ?: layout.buildDirectory.dir("million").get().asFile.path

tasks.register<JavaExec>("millionGenerate") {
    group = "verification"
    description = "يبني قواعد المليون الخمسة (عميل · مورد · صنف · فاتورة ببنود · سنة)"
    classpath = sourceSets["main"].runtimeClasspath
    mainClass.set("com.almandoub.nativeapp.MillionKt")
    maxHeapSize = "3g"
    args = listOf("gen", "all", "1000000", millionDir)
    doFirst { file(millionDir).mkdirs() }
}

tasks.register<JavaExec>("millionGate") {
    group = "verification"
    description = "بوابة المقاسات: تفشل لو أي عملية عدّت ١٠٠٠ مللي أو الرام عدّت ٥٠ ميجا"
    classpath = sourceSets["main"].runtimeClasspath
    mainClass.set("com.almandoub.nativeapp.MillionKt")
    maxHeapSize = "3g"
    args = listOf("gate", millionDir)
    // exit code 1 من البرنامج = فشل البناء (JavaExec بيفشل تلقائيًا على exit != 0)
}
