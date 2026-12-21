// SPDX-License-Identifier: Apache-2.0

pluginManagement {
    repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        if (providers.gradleProperty("stageCxr").orNull.toBoolean()
            && !providers.gradleProperty("stageCxrAar").isPresent) {
            exclusiveContent {
                forRepository { maven("https://maven.rokid.com/repository/maven-public/") }
                filter { includeModule("com.rokid.cxr", "cxr-service-bridge") }
            }
        }
    }
}
rootProject.name = "RokidSSVEPProbe"
include(":app")
include(":stage")
