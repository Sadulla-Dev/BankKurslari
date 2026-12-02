package com.example.bankkurslari

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.LocationManager
import androidx.compose.foundation.Image
import androidx.compose.runtime.Composable
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.debounce
import kotlin.math.PI
import kotlin.math.ln
import kotlin.math.pow
import kotlin.math.sin
import kotlinx.coroutines.flow.filterNotNull
import kotlinx.coroutines.launch
import org.maplibre.compose.camera.CameraAnimation
import org.maplibre.compose.camera.CameraPosition
import org.maplibre.compose.camera.CameraUpdate
import org.maplibre.compose.camera.Viewport
import org.maplibre.compose.interaction.ClickResult
import org.maplibre.compose.interaction.MapInteractions
import org.maplibre.compose.map.CameraConstraints
import org.maplibre.compose.map.MapState
import org.maplibre.compose.map.MaplibreMap
import org.maplibre.compose.map.rememberMapState
import org.maplibre.compose.overlay.MapOverlay
import org.maplibre.compose.overlay.include
import org.maplibre.compose.style.BaseStyle
import org.maplibre.compose.util.DpPadding
import org.maplibre.spatialk.geojson.BoundingBox
import org.maplibre.spatialk.geojson.Position
import kotlin.time.Duration.Companion.milliseconds
import androidx.compose.runtime.produceState
import androidx.compose.ui.graphics.Color
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import org.maplibre.compose.expressions.dsl.asNumber
import org.maplibre.compose.expressions.dsl.const
import org.maplibre.compose.expressions.dsl.convertToString
import org.maplibre.compose.expressions.dsl.feature
import org.maplibre.compose.expressions.dsl.format
import org.maplibre.compose.expressions.dsl.gt
import org.maplibre.compose.expressions.dsl.plus
import org.maplibre.compose.expressions.dsl.span
import org.maplibre.compose.expressions.dsl.step
import org.maplibre.compose.expressions.value.FloatValue
import org.maplibre.compose.layers.CircleLayer
import org.maplibre.compose.layers.SymbolLayer
import org.maplibre.compose.sources.GeoJsonData
import org.maplibre.compose.sources.GeoJsonOptions
import org.maplibre.compose.sources.rememberGeoJsonSource
import org.maplibre.spatialk.geojson.Point
import androidx.compose.ui.unit.sp
import com.example.bankkurslari.ui.theme.VsCard
import com.example.bankkurslari.ui.theme.VsInk
import com.example.bankkurslari.ui.theme.VsInkSoft

// OpenFreeMap vector styles (positron = quiet grey basemap so pins carry the data): free, no API key, OSM data (attribution shown by the map).
private const val STYLE_LIGHT = "https://tiles.openfreemap.org/styles/positron"
private const val STYLE_DARK = "https://tiles.openfreemap.org/styles/dark"

private fun lastKnownLocation(context: Context): Pair<Double, Double>? {
    val granted = listOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION)
        .any { ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED }
    if (!granted) return null
    val lm = context.getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
    return runCatching {
        lm.getProviders(true)
            .mapNotNull { @Suppress("MissingPermission") lm.getLastKnownLocation(it) }
            .maxByOrNull { it.time }
            ?.let { it.latitude to it.longitude }
    }.getOrNull()
}

private fun bounds(north: Double, east: Double, south: Double, west: Double) = BoundingBox(west, south, east, north)

private class LibreController(
    private val state: MapState,
    private val scope: CoroutineScope,
    private val context: Context
) : MapController {
    override fun animateTo(lat: Double, lng: Double, zoom: Double?) {
        scope.launch {
            runCatching {
                state.animateCamera(CameraUpdate(target = Position(lng, lat), zoom = zoom), CameraAnimation.Ease(600.milliseconds))
            }
        }
    }

    override fun fitBounds(north: Double, east: Double, south: Double, west: Double, paddingDp: Int, animate: Boolean) {
        val pad = DpPadding(paddingDp.dp, paddingDp.dp, paddingDp.dp, paddingDp.dp)
        scope.launch {
            runCatching {
                if (animate) {
                    val cam = state.cameraForBounds(bounds(north, east, south, west), fitPadding = pad)
                    state.animateCamera(cam.toCameraUpdate(), CameraAnimation.Ease(600.milliseconds))
                } else {
                    state.fitCameraToBounds(bounds(north, east, south, west), fitPadding = pad)
                }
            }
        }
    }

    override fun myLocation(): Pair<Double, Double>? = lastKnownLocation(context)
}

@OptIn(FlowPreview::class)
@Composable
actual fun BankMapView(
    modifier: Modifier,
    darkMode: Boolean,
    pins: List<MapPin>,
    selectedId: String?,
    labelMode: MapLabel,
    sell: Boolean,
    best: Double?,
    showMyLocation: Boolean,
    active: Boolean,
    onPinTap: (MapPin) -> Unit,
    onGroupTap: (List<MapPin>) -> Unit,
    onController: (MapController) -> Unit,
    onTileFailure: (Boolean) -> Unit
) {
    val context = LocalContext.current
    val density = LocalDensity.current.density
    // Tight images: taps are hit-tested in code, so pins never swallow pan / pinch gestures.
    val renderer = rememberPinRenderer(touchPadding = false)
    val tapPin by rememberUpdatedState(onPinTap)
    val tapGroup by rememberUpdatedState(onGroupTap)
    val scope = rememberCoroutineScope()

    // ATMs are drawn by the map itself (a clustered GeoJSON source), not as Compose overlays: thousands of them stay
    // in step with the map while it moves, with no rebuilds, pop-in or flicker. Other pins stay overlays.
    val atmPins = remember(pins) { pins.filter { it.kind == MapPinKind.ATM } }
    val otherPins = remember(pins) { pins.filter { it.kind != MapPinKind.ATM } }
    val atmData by produceState<GeoJsonData>(GeoJsonData.JsonString(EMPTY_FC), atmPins) {
        value = withContext(Dispatchers.Default) { GeoJsonData.JsonString(atmGeoJson(atmPins)) }
    }
    val currentAtmPins by rememberUpdatedState(atmPins)
    val ringFill = VsCard
    val ringLine = VsInkSoft
    val ringText = VsInk
    var mapStateRef by remember { mutableStateOf<MapState?>(null) }

    val mapState = rememberMapState(
        baseStyle = BaseStyle.Uri(if (darkMode) STYLE_DARK else STYLE_LIGHT),
        initialCameraPosition = CameraPosition(target = Position(69.279, 41.311), zoom = 11.0)
    ) {
        AtmLayers(atmData, ringFill, ringLine, ringText) { feature, isCluster, expansionZoom ->
            val at = (feature.geometry as? Point)?.coordinates
            if (isCluster) {
                if (at != null) mapStateRef?.let { st ->
                    scope.launch {
                        runCatching {
                            st.animateCamera(CameraUpdate(target = at, zoom = expansionZoom()), CameraAnimation.Ease(500.milliseconds))
                        }
                    }
                }
            } else {
                feature.properties?.get("i")?.jsonPrimitive?.intOrNull?.let { currentAtmPins.getOrNull(it) }?.let { tapPin(it) }
            }
        }
    }
    mapStateRef = mapState

    LaunchedEffect(mapState) {
        onTileFailure(false)
        onController(LibreController(mapState, scope, context))
    }

    // Markers are rebuilt only when the camera settles; while it moves they ride along via placedAt. Rebuilding
    // during a pinch (every few frames) is what froze zooming on phones.
    var settled by remember { mutableStateOf<Viewport?>(null) }
    LaunchedEffect(mapState) {
        snapshotFlow { mapState.viewport }
            .filterNotNull()
            .debounce(150)
            .collect { settled = it }
    }
    var viewSize by remember { mutableStateOf(androidx.compose.ui.unit.IntSize.Zero) }
    LaunchedEffect(mapState, active, viewSize) {
        if (!active || viewSize.width == 0 || viewSize.height == 0) return@LaunchedEffect
        mapState.viewport?.let { settled = it }
        // The map may have been composed behind another tab with an empty/stale viewport.
        // Re-apply its current camera once it is visible and measured so MapLibre publishes the first viewport.
        runCatching {
            mapState.animateCamera(mapState.cameraPosition.toCameraUpdate(), CameraAnimation.Ease(1.milliseconds))
        }
    }
    // Off the main thread: only the pins near the viewport, placed with plain Web Mercator maths (the map neither
    // rotates nor tilts), so no call into the map per pin. The last result stays on screen while the next is built.
    val specs by produceState(emptyList<MarkerSpec>(), settled, otherPins, selectedId, labelMode, sell, best, viewSize) {
        val vp = settled ?: return@produceState
        val w = viewSize.width.toFloat()
        val h = viewSize.height.toFloat()
        if (w <= 0f || h <= 0f) return@produceState
        value = withContext(Dispatchers.Default) {
            val sw = vp.visibleBounds.southwest
            val ne = vp.visibleBounds.northeast
            // Grown by half a viewport each way: pins just off screen are already decided, so scrolling reveals no surprises.
            val padLat = (ne.latitude - sw.latitude) * 0.5
            val padLng = (ne.longitude - sw.longitude) * 0.5
            val inView = otherPins.filter {
                it.lat in (sw.latitude - padLat)..(ne.latitude + padLat) && it.lng in (sw.longitude - padLng)..(ne.longitude + padLng)
            }
            val cam = vp.cameraPosition
            val project = mercatorProjector(cam.target.latitude, cam.target.longitude, cam.zoom, density, w, h)
            buildMarkerSpecs(inView, selectedId, labelMode, sell, best, cam.zoom, density, w, h, project)
        }
    }

    var myLoc by remember { mutableStateOf<Pair<Double, Double>?>(null) }
    LaunchedEffect(showMyLocation) {
        if (!showMyLocation) {
            myLoc = null
            return@LaunchedEffect
        }
        while (true) {
            myLoc = lastKnownLocation(context)
            delay(10_000)
        }
    }

    fun onTap(spec: MarkerSpec) {
        val group = spec.cluster
        when {
            group != null -> {
                if (!clusterCanSplit(group, mapState.cameraPosition.zoom)) tapGroup(group) else scope.launch {
                    val pad = DpPadding(64.dp, 64.dp, 64.dp, 64.dp)
                    runCatching {
                        val cam = mapState.cameraForBounds(
                            bounds(group.maxOf { it.lat }, group.maxOf { it.lng }, group.minOf { it.lat }, group.minOf { it.lng }),
                            fitPadding = pad
                        )
                        mapState.animateCamera(cam.toCameraUpdate(), CameraAnimation.Ease(500.milliseconds))
                    }
                }
            }
            spec.pin != null -> tapPin(spec.pin)
        }
    }
    val currentSpecs by rememberUpdatedState(specs)

    MaplibreMap(
        modifier = modifier.onSizeChanged { viewSize = it },
        state = mapState,
        cameraConstraints = CameraConstraints(minZoom = 4.0, maxZoom = 18.0),
        interactions = MapInteractions {
            camera {
                rotate { enabled = false }
                tilt { enabled = false }
            }
            callbacks {
                click {
                    onEvent { ev ->
                        val hit = hitTestMarkers(
                            currentSpecs,
                            ev.screenOffset.x.value * density,
                            ev.screenOffset.y.value * density,
                            minTouch = 44 * density,
                            project = { lat, lng ->
                                mapState.screenLocationFromPosition(Position(lng, lat))?.let { it.x.value * density to it.y.value * density }
                            },
                            sizeOf = { spec -> renderer.image(spec).let { it.width.toFloat() to it.height.toFloat() } }
                        )
                        if (hit != null) {
                            onTap(hit)
                            ClickResult.Consume
                        } else {
                            ClickResult.Pass
                        }
                    }
                }
            }
        },
        overlay = {
            include(MapOverlay.AttributionOnly)
            myLoc?.let { (lat, lng) ->
                Image(renderer.locationDot(), null, Modifier.placedAt(Position(lng, lat)).zIndex(3f))
            }
            // The chosen ATM: the one overlay of the ATM layer, so it stands out above its neighbours.
            atmPins.firstOrNull { it.id == selectedId }?.let { p ->
                val spec = MarkerSpec(MarkerKind.ATM, p.lat, p.lng, selected = true, pin = p, count = p.atmTotal)
                Image(renderer.image(spec), p.title, Modifier.placedAt(Position(p.lng, p.lat)).zIndex(2f))
            }
            specs.forEach { spec ->
                key(spec.imageKey, spec.lat, spec.lng) {
                    Image(
                        bitmap = renderer.image(spec),
                        contentDescription = spec.pin?.let { "${it.title} ${spec.text}" } ?: spec.text,
                        modifier = Modifier
                            .placedAt(Position(spec.lng, spec.lat), if (spec.anchorBottom) Alignment.BottomCenter else Alignment.Center)
                            .zIndex(if (spec.selected) 2f else if (spec.cluster != null) 1f else 0f)
                    )
                }
            }
        }
    )
}

private const val EMPTY_FC = """{"type":"FeatureCollection","features":[]}"""

/** One point per ATM spot: "i" = index in the ATM pin list, "n" = ATMs standing there. */
private fun atmGeoJson(pins: List<MapPin>): String = buildString(pins.size * 72 + 48) {
    append("""{"type":"FeatureCollection","features":[""")
    pins.forEachIndexed { i, p ->
        if (i > 0) append(',')
        append("""{"type":"Feature","geometry":{"type":"Point","coordinates":[""")
        append(p.lng).append(',').append(p.lat)
        append("""]},"properties":{"i":""").append(i).append(""","n":""").append(p.atmTotal).append("}}")
    }
    append("]}")
}

/**
 * The ATM layer: rings like the overlay pins, clustered natively (by count of ATMs, not of spots) up to street
 * zoom; a ring with a number = a cluster, or one spot with several ATMs. [onTap] gets the tapped feature,
 * whether it is a cluster, and a way to ask the zoom that splits it.
 */
@Composable
@org.maplibre.compose.util.MaplibreComposable
private fun AtmLayers(
    data: GeoJsonData,
    fill: Color,
    line: Color,
    text: Color,
    onTap: (org.maplibre.spatialk.geojson.Feature<org.maplibre.spatialk.geojson.Geometry, kotlinx.serialization.json.JsonObject?>, Boolean, suspend () -> Double) -> Unit
) {
    val source = rememberGeoJsonSource(
        data,
        GeoJsonOptions(
            cluster = true,
            clusterRadius = 44,
            clusterMaxZoom = 15,
            clusterProperties = mapOf(
                "total" to GeoJsonOptions.ClusterPropertyAggregator<FloatValue>(
                    mapper = feature["n"].asNumber(const(1)),
                    reducer = feature.accumulated().asNumber() + feature["total"].asNumber()
                )
            )
        )
    )
    val total = feature["total"].asNumber(feature["n"], const(1))
    val handle = org.maplibre.compose.map.LocalMapState.current
    val click: org.maplibre.compose.layers.FeaturesClickHandler = { features ->
        val f = features.firstOrNull()
        if (f != null) {
            val cluster = source.isCluster(f)
            onTap(f, cluster) { handle?.style?.sources?.get(source)?.getClusterExpansionZoom(f) ?: 16.0 }
        }
        ClickResult.Consume
    }
    CircleLayer(
        id = "atm-rings",
        source = source,
        minZoom = 12f,
        color = const(fill),
        strokeColor = const(line),
        strokeWidth = const(2.dp),
        radius = step(total, const(6.dp), 2 to const(12.dp), 10 to const(14.dp), 100 to const(17.dp), 1000 to const(20.dp)),
        onClick = click,
        hitPadding = 10.dp
    )
    SymbolLayer(
        id = "atm-counts",
        source = source,
        minZoom = 12f,
        filter = total gt const(1f),
        textField = format(span(total.convertToString())),
        textFont = const(listOf("Noto Sans Bold")),
        textSize = const(11.sp),
        textColor = const(text),
        textAllowOverlap = const(true),
        textIgnorePlacement = const(true)
    )
}

/**
 * Coordinate -> screen px for a north-up, untilted camera: MapLibre's world is 512 dp wide at zoom 0 and the
 * camera target sits in the middle of the view.
 */
internal fun mercatorProjector(
    centerLat: Double, centerLng: Double, zoom: Double, density: Float, viewW: Float, viewH: Float
): (Double, Double) -> Pair<Float, Float> {
    val world = 512.0 * 2.0.pow(zoom) * density
    fun mx(lng: Double) = (lng + 180.0) / 360.0
    fun my(lat: Double): Double {
        val s = sin(lat.coerceIn(-85.0511, 85.0511) * PI / 180.0)
        return 0.5 - ln((1 + s) / (1 - s)) / (4 * PI)
    }
    val cx = mx(centerLng)
    val cy = my(centerLat)
    return { lat, lng -> ((mx(lng) - cx) * world + viewW / 2).toFloat() to ((my(lat) - cy) * world + viewH / 2).toFloat() }
}
