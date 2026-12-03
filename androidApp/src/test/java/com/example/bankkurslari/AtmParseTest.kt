package com.example.bankkurslari

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AtmParseTest {
    @Test
    fun readsTheBanksOwnFields() {
        val body = """{"count":2,"atms":[
            {"bank":"BRB","name":"Nukus BXO","address":"Nukus shahri, 28-A uy","h24":true,"cards":["UZCARD","HUMO"],"cashIn":true,"fx":true,"n":3,"lat":42.457739,"lng":59.596726,"source":"brb.uz"},
            {"bank":"Asakabank","address":"Andijon","approx":true,"lat":40.78,"lng":72.34,"source":"bank.uz"}
        ]}"""
        val (brb, asaka) = parseAtms(body)
        assertEquals("BRB", brb.bank)
        assertEquals("Nukus shahri, 28-A uy", brb.address)
        assertEquals(listOf("UZCARD", "HUMO"), brb.cards)
        assertTrue(brb.h24 && brb.cashIn && brb.fx)
        assertFalse(brb.usd || brb.approx)
        assertEquals(3, brb.count)
        assertTrue(asaka.approx)
        assertEquals("", asaka.name)
        assertEquals(1, asaka.count)
        assertTrue(asaka.cards.isEmpty())
    }

    @Test
    fun attachesTheBanksTopUpFee() {
        val body = """{"atms":[
            {"bank":"MKBank","lat":41.3,"lng":69.2},
            {"bank":"Kapitalbank","lat":41.3,"lng":69.2},
            {"bank":"Mybank","lat":41.3,"lng":69.2}
        ],"fees":{"MKBank":{"own":1,"other":3,"level":"call"},"Kapitalbank":{"own":0,"other":null},"Garant bank":{"own":null,"other":null}}}"""
        val (mk, kap, my) = parseAtms(body)
        assertEquals(AtmFee(1.0, 3.0), mk.fee)
        assertEquals(AtmFee(0.0, null), kap.fee)
        assertEquals(null, my.fee)
    }

    @Test
    fun feePercentFormat() {
        assertEquals("0,5%", atmFeePct(0.5, Lang.UZ))
        assertEquals("0.5%", atmFeePct(0.5, Lang.EN))
        assertEquals("1%", atmFeePct(1.0, Lang.RU))
    }

    @Test
    fun oldPayloadStillParses() {
        val old = """{"atms":[{"bank":"Xalq Banki","name":"Xalq bank","address":"Toshkent","lat":41.3,"lng":69.2}]}"""
        val atm = parseAtms(old).single()
        assertEquals("Xalq bank", atm.name)
        assertFalse(atm.h24 || atm.approx)
    }
}
