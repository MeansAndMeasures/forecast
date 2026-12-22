/** What METAR, AirNow and the Weather Service sent on 2026-12-22 at 5:15 PM, trimmed to the fields the pages read. */
export const AT = 1797981340371;

const metar = (icaoId: string, name: string, lat: number, lon: number, obsTime: number, temp: number, dewp: number, wdir: number, wspd: number, altim: number, rawOb: string) => ({
  icaoId, name, lat, lon, obsTime, temp, dewp, wdir, wspd, altim, rawOb, cover: "OVC", visib: "10+", metarType: "METAR",
  receiptTime: "2026-12-22T22:58:03.806Z", reportTime: "2026-12-22T23:00:00.000Z",
});
export const METAR = [
  metar("KGPH", "Mosby/Midwest Air Center, MO, US", 39.3248, -94.3082, 1797981300, 11, 5, 330, 9, 999.7, "METAR KGPH 222315Z AUTO 33009KT 10SM BKN040 BKN049 OVC065 11/05 A2952 RMK AO2"),
  metar("KMKC", "Kansas City/Wheeler Downtown Arpt, MO, US", 39.1279, -94.5892, 1797980040, 12.2, 5.6, 330, 13, 999.1, "METAR KMKC 222254Z 33013KT 10SM BKN037 BKN046 OVC070 12/06 A2950 RMK AO2 WSHFT 2156 SLP984 T01220056"),
  metar("KLXT", "Lee's Summit Muni, MO, US", 38.9577, -94.3712, 1797979980, 17.8, 11.1, 220, 8, 998.1, "METAR KLXT 222253Z AUTO 22008KT 10SM OVC065 18/11 A2947 RMK AO2 SLP974 T01780111 $"),
  metar("KMCI", "Kansas City Intl, MO, US", 39.2975, -94.7309, 1797979980, 9.4, 3.9, 330, 12, 999.4, "METAR KMCI 222253Z 33012G18KT 10SM OVC032 09/04 A2951 RMK AO2 RAB32E42 SLP988 T00940039 PNO $"),
  metar("KIXD", "Olathe/New Century Arpt, KS, US", 38.8221, -94.8902, 1797979980, 11.7, 5.6, 340, 18, 998.7, "METAR KIXD 222253Z 34018G22KT 10SM OVC035 12/06 A2949 RMK AO2 WSHFT 2159 SLP982 T01170056"),
  metar("KOJC", "Olathe/Johnson Cnty, KS, US", 38.85, -94.7395, 1797979980, 12.2, 5.6, 340, 11, 998.4, "METAR KOJC 222253Z 34011G20KT 10SM SCT035 BKN043 OVC080 12/06 A2948 RMK AO2 WSHFT 2227 SLP979 T01220056"),
];

const air = (siteName: string, parameterName: string, nowcastAQI: number) => ({
  dateObserved: "2026-12-22", hourObserved: "17:00", localTimeZone: "CST", reportingAreaName: "Kansas City",
  siteName, parameterName, nowcastAQI, aqiCategoryName: "Good",
});
export const AIRNOW = [air("Troost", "PM2.5", 13), air("Heritage Park", "OZONE", 23), air("Troost", "PM10", 23)];

export const ADVISORY = {
  id: "https://api.weather.gov/alerts/urn:oid:2.49.0.1.840.0.2b7b.004.1",
  event: "Winter Weather Advisory",
  headline: "Winter Weather Advisory issued December 22 at 11:31AM CST until December 23 at 3:00PM CST by NWS Kansas City/Pleasant Hill MO",
  description:
    "* WHAT...Snow expected. Total snow accumulations up to one inch.\nWinds gusting as high as 45 mph.\n\n* WHERE...Portions of east central and northeast Kansas and north\ncentral and west central Missouri.\n\n* WHEN...From 3 AM to 3 PM CST Wednesday.\n\n* IMPACTS...Plan on slippery road conditions. The hazardous\nconditions will impact the Wednesday morning commute.",
  instruction: "Slow down and use caution while traveling.\n\nThe latest road conditions in Kansas can be obtained by calling 5 1 1\nand in Missouri by visiting traveler.modot.org.",
  severity: "Moderate",
  urgency: "Expected",
  certainty: "Likely",
  sent: "2026-12-22T11:31:00-06:00",
  effective: "2026-12-22T11:31:00-06:00",
  onset: "2026-12-23T03:00:00-06:00",
  expires: "2026-12-22T23:45:00-06:00",
  ends: "2026-12-23T15:00:00-06:00",
  senderName: "NWS Kansas City/Pleasant Hill MO",
  areaDesc: "Caldwell; Clay; Jackson",
  geocode: { UGC: ["MOZ022", "MOZ029", "MOZ037"], SAME: ["029025", "029047", "029095"] },
  geometry: null,
};
