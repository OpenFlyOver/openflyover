// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import gpxText from './__fixtures__/two-segments.gpx?raw'
import { buildFitActivity } from './__fixtures__/fit-activity'
import { MAX_TRACK_FILE_BYTES, TRACK_COLORS, assignColors, importFile, importText, supportedExtension } from './index'

describe('TRACK_COLORS / assignColors', () => {
  it('cycles through the palette from colorIndex', () => {
    const last = TRACK_COLORS.length - 1
    const tracks = importText(gpxText, 'a.gpx')
    expect(tracks[0].color).toBe(TRACK_COLORS[0])
    expect(importText(gpxText, 'a.gpx', last)[0].color).toBe(TRACK_COLORS[last])
    expect(importText(gpxText, 'a.gpx', last + 1)[0].color).toBe(TRACK_COLORS[0])
    expect(importText(gpxText, 'a.gpx', -1)[0].color).toBe(TRACK_COLORS[last])

    const many = importText(
      `<gpx><trk><trkseg><trkpt lat="1" lon="1"/></trkseg></trk><trk><trkseg><trkpt lat="1" lon="1"/></trkseg></trk></gpx>`,
      'm.gpx',
      last,
    )
    expect(many.map((t) => t.color)).toEqual([TRACK_COLORS[last], TRACK_COLORS[0]])
    expect(assignColors([], 2)).toEqual([])
  })
})

describe('supportedExtension', () => {
  it('is case-insensitive and rejects other formats', () => {
    expect(supportedExtension('a.gpx')).toBe('gpx')
    expect(supportedExtension('A.GPX')).toBe('gpx')
    expect(supportedExtension('rando.Fit')).toBe('fit')
    expect(supportedExtension('vol.IGC')).toBe('igc')
    expect(supportedExtension('a.gpx.zip')).toBeUndefined()
    expect(supportedExtension('a.kml')).toBe('kml')
    expect(supportedExtension('Vol.KMZ')).toBe('kmz')
    expect(supportedExtension('a.kml.zip')).toBeUndefined()
    expect(supportedExtension('gpx')).toBeUndefined()
  })
})

describe('importFile', () => {
  it('imports an IGC File: a paragliding track in the colour asked for', async () => {
    const igc = ['AXYZ', 'HFDTE150921', 'B1123454553412N00652087EA01850019050000', 'B1123464553420N00652100EA01852019070000'].join('\n')
    const tracks = await importFile(new File([igc], 'Vol.IGC'), 2)
    expect(tracks).toHaveLength(1)
    expect(tracks[0]).toMatchObject({ name: 'Vol', activityType: 'paragliding', color: TRACK_COLORS[2] })
    expect(tracks[0].stats.pointCount).toBe(2)
  })

  it('imports a GPX File (upper-case extension)', async () => {
    const file = new File([gpxText], 'Montée.GPX', { type: 'application/gpx+xml' })
    const tracks = await importFile(file, 1)
    expect(tracks).toHaveLength(1)
    expect(tracks[0].name).toBe('Montée test')
    expect(tracks[0].color).toBe(TRACK_COLORS[1])
  })

  it('imports a FIT File', async () => {
    const file = new File([buildFitActivity()], 'rando.fit')
    const tracks = await importFile(file)
    expect(tracks).toHaveLength(1)
    expect(tracks[0].source).toBe('fit')
    expect(tracks[0].name).toBe('rando')
    expect(tracks[0].color).toBe(TRACK_COLORS[0])
  })

  it('rejects unsupported formats with a French message', async () => {
    await expect(importFile(new File(['x'], 'trace.tcx'))).rejects.toThrow('Format non supporté : .tcx')
    await expect(importFile(new File(['x'], 'sansextension'))).rejects.toThrow(/Format non supporté/)
  })

  it('refuses a track file over MAX_TRACK_FILE_BYTES unread, naming it and the limit', async () => {
    const heavy = Object.defineProperty(new File([gpxText], 'raid.gpx'), 'size', { value: MAX_TRACK_FILE_BYTES + 1 })
    await expect(importFile(heavy)).rejects.toThrow('« raid.gpx » trop lourd (65 Mo) : 64 Mo au plus.')
  })

  it('reads a GPX in ISO-8859-1 by the encoding its XML declaration names', async () => {
    const xml = `<?xml version="1.0" encoding="ISO-8859-1"?><gpx><trk><name>Montée d'été</name><trkseg><trkpt lat="45" lon="6"/></trkseg></trk></gpx>`
    const latin1 = Uint8Array.from(xml, (c) => c.charCodeAt(0))
    expect((await importFile(new File([latin1], 'a.gpx')))[0].name).toBe("Montée d'été")
    // an encoding nobody knows: read as UTF-8
    const unknown = `<?xml version="1.0" encoding="x-inconnu"?><gpx><trk><name>Été</name><trkseg><trkpt lat="45" lon="6"/></trkseg></trk></gpx>`
    expect((await importFile(new File([unknown], 'b.gpx')))[0].name).toBe('Été')
  })

  it('reads a KML and an IGC in UTF-16, by their byte order mark', async () => {
    const utf16 = (text: string, bigEndian: boolean) => {
      const bytes = new Uint8Array(2 + text.length * 2)
      const view = new DataView(bytes.buffer)
      view.setUint16(0, 0xfeff, !bigEndian)
      for (let i = 0; i < text.length; i++) view.setUint16(2 + i * 2, text.charCodeAt(i), !bigEndian)
      return bytes
    }
    const kml = `<?xml version="1.0" encoding="UTF-16"?><kml><Placemark><name>Crête</name><LineString><coordinates>6,45,100 6.1,45.1,200</coordinates></LineString></Placemark></kml>`
    expect((await importFile(new File([utf16(kml, false)], 'a.kml')))[0].name).toBe('Crête')
    expect((await importFile(new File([utf16(kml, true)], 'b.kml')))[0].name).toBe('Crête')
    const igc = ['AXYZ', 'HFDTE150921', 'B1123454553412N00652087EA01850019050000', 'B1123464553420N00652100EA01852019070000'].join('\n')
    expect((await importFile(new File([utf16(igc, false)], 'vol.igc')))[0].stats.pointCount).toBe(2)
  })

  it('propagates parser errors', async () => {
    await expect(importFile(new File(['<gpx></gpx>'], 'vide.gpx'))).rejects.toThrow(/Fichier GPX invalide/)
  })
})
