package com.example.bankkurslari

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonObject
import platform.Foundation.NSNotificationCenter
import platform.Foundation.NSOperationQueue
import platform.Foundation.NSUUID
import platform.UIKit.UIApplicationDidBecomeActiveNotification
import platform.UIKit.UIDevice
import kotlin.concurrent.AtomicInt

/*
 * PostHog on iOS without the SDK: each event is one POST to the capture endpoint, the same anonymous setup as Android
 * (Platform.android.kt) and the site (web/public/ev.js): a random install id kept in NSUserDefaults, no person
 * profiles, no GeoIP, no screen or text capture. Off in debug builds. "Application Opened" is sent each time the app
 * comes to the foreground, like the Android SDK's lifecycle event, so the same DAU and retention insights work.
 */

/** Project API key (phc_...), public by design: it can only send events. Same project as gradle.properties posthog.apiKey. */
private const val PH_KEY = "phc_DiJNwwWxFrpnUrKVqqp6Sqh48oH9U3LJHSXVCfiWJP54"
private const val PH_URL = "https://us.i.posthog.com/i/v0/e/"
private const val ID_KEY = "ph_install_id"

private val started = AtomicInt(0)
private val phScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

private val installId: String by lazy {
    appStore().getString(ID_KEY) ?: NSUUID().UUIDString().lowercase().also { appStore().putString(ID_KEY, it) }
}

/** Starts analytics: called once from [MainViewController]. */
fun initAnalytics() {
    if (isDebugBuild() || PH_KEY.isBlank() || !started.compareAndSet(0, 1)) return
    // Also fires on the cold start (the app becomes active after this runs), so no separate send here.
    NSNotificationCenter.defaultCenter.addObserverForName(
        UIApplicationDidBecomeActiveNotification, null, NSOperationQueue.mainQueue
    ) { _ -> analyticsCapture("Application Opened") }
}

actual fun analyticsCapture(event: String, props: Map<String, Any>) {
    if (started.value == 0) return
    val body = buildJsonObject {
        put("api_key", PH_KEY)
        put("event", event)
        put("distinct_id", installId)
        putJsonObject("properties") {
            props.forEach { (k, v) ->
                put(k, when (v) {
                    is Number -> JsonPrimitive(v)
                    is Boolean -> JsonPrimitive(v)
                    else -> JsonPrimitive(v.toString())
                })
            }
            put("\$lib", "qulaykurs-ios")
            put("\$os", "iOS")
            put("\$os_version", UIDevice.currentDevice.systemVersion)
            put("\$app_version", appVersion)
            put("\$process_person_profile", false)
            put("\$geoip_disable", true)
        }
    }.toString()
    phScope.launch { runCatching { httpPostJson(PH_URL, body, 10_000) } }
}
