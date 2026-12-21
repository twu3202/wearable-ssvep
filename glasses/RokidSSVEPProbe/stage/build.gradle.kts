// SPDX-License-Identifier: Apache-2.0

plugins { id("com.android.application") }

val stageAssets = layout.buildDirectory.dir("generated/stageAssets")
val prepareStageAssets = tasks.register<Sync>("prepareStageAssets") {
    val scenes = rootProject.file("../../stage/public/scenes.json")
    inputs.file(scenes)
    from(scenes, rootProject.file("../../LICENSE"), rootProject.file("../../NOTICE"))
    into(stageAssets)
}
tasks.named("preBuild") { dependsOn(prepareStageAssets) }

android {
    namespace = "com.eegdrone.stage"
    compileSdk = 34
    defaultConfig {
        applicationId = "com.eegdrone.stage"
        minSdk = 31
        targetSdk = 34
        versionCode = 1
        versionName = "1.0"
    }
    sourceSets.getByName("main").assets.srcDir(stageAssets)
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies { testImplementation("junit:junit:4.13.2") }
