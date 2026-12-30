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
}
