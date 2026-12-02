package com.example.bankkurslari

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.random.Random

class AtmClusterTest {
    private fun atm(i: Int, lat: Double, lng: Double) =
        MapPin("a$i", MapPinKind.ATM, lat, lng, "Bank", null, null, null, "bank", null, null, false, false)

    private fun specs(pins: List<MapPin>, zoom: Double, selectedId: String? = null) =
        buildMarkerSpecs(pins, selectedId, MapLabel.BOTH, false, null, zoom, 2f) { _, _ -> 0f to 0f }

    @Test
    fun thousandsOfAtmsBecomeAFewMarkers() {
        val rnd = Random(1)
        val pins = List(3500) { atm(it, 41.25 + rnd.nextDouble() * 0.12, 69.18 + rnd.nextDouble() * 0.20) }
        val out = specs(pins, 12.0)
        assertTrue("got ${out.size}", out.size <= 121)
        // Under the cap nothing is lost: every ATM is in exactly one marker.
        val out13 = specs(pins, 13.0)
        if (out13.size < 120) assertEquals(pins.size, out13.sumOf { it.cluster?.size ?: 1 })
    }

    @Test
    fun clustersDoNotDependOnTheCamera() {
        val pins = List(200) { atm(it, 41.3 + it * 0.0007, 69.25 + (it % 13) * 0.0011) }
        val a = specs(pins, 14.2).map { it.imageKey to (it.lat to it.lng) }.toSet()
        val b = specs(pins.shuffled(Random(3)), 14.7).map { it.imageKey to (it.lat to it.lng) }.toSet()
        assertEquals(a, b)
    }

    @Test
    fun selectedAtmStandsAlone() {
        val pins = List(50) { atm(it, 41.3, 69.25) }
        val out = specs(pins, 15.0, selectedId = "a7")
        assertTrue(out.any { it.selected && it.pin?.id == "a7" })
        assertEquals(49, out.single { it.cluster != null }.cluster!!.size)
    }

    @Test
    fun noAtmsBelowCityZoom() {
        assertTrue(specs(listOf(atm(0, 41.3, 69.25)), 11.5).isEmpty())
    }

    @Test
    fun atmsInOneBuildingShareASpot() {
        val a = Atm("Kapitalbank", "", 41.311000, 69.279000, count = 2)
        val b = Atm("Hamkorbank", "", 41.311050, 69.279080)   // ~9 m away
        val c = Atm("NBU", "", 41.311000, 69.279000)          // same point
        val far = Atm("NBU", "", 41.312000, 69.279000)        // ~110 m away
        val spots = atmSpots(listOf(a, b, far, c))
        assertEquals(2, spots.size)
        assertEquals(listOf(a, b, c), spots[0])
        assertEquals(listOf(far), spots[1])
        val pin = MapPin("s", MapPinKind.ATM, a.lat, a.lng, a.bank, null, null, null, "", null, null, false, false, atms = spots[0])
        assertEquals(4, pin.atmTotal)
    }
}
