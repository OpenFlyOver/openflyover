import { t } from '../i18n'
/**
 * Which tile sources may be downloaded ahead for offline use, read from each provider's terms (October 2026, links
 * and reasons in docs/sources.md, « Attributions, licenses and offline use »). A source missing from this table is refused.
 */

export interface OfflinePolicy {
  /** sources of one provider share its daily limit */
  provider: string
  allowed: boolean
  /** why (shown when refused, or as a caution when allowed for personal use only) */
  reason: string
  /** allowed for a personal, non-commercial use only, at a gentle pace (the reason is shown as a caution) */
  personalUse?: boolean
  /** tiles per day and per device at most; absent = no limit beyond the polite pace */
  dailyLimit?: number
  /** average tile size measured around Chamonix (bytes), for the estimate */
  typicalTileBytes: number
}

// The reasons are read when shown (getters), so they follow the language of the interface
const ign = (typicalTileBytes: number): OfflinePolicy => ({
  provider: 'ign',
  allowed: true,
  get reason() {
    return t('offline.policy.ign')
  },
  dailyLimit: 50_000,
  typicalTileBytes,
})
// Personal, non-commercial project: these providers discourage bulk downloads, so they are allowed with a low daily
// cap (a short corridor, once) and the caution is shown in the panel.
const swisstopo = (typicalTileBytes: number): OfflinePolicy => ({
  provider: 'swisstopo',
  allowed: true,
  personalUse: true,
  get reason() {
    return t('offline.policy.swisstopo')
  },
  dailyLimit: 10_000,
  typicalTileBytes,
})

// Open licences (CC BY, CC0, Zero): copying is allowed. `openData` where the provider states that no condition of use applies;
// `openDataCareful` where its terms say nothing about bulk downloads, or ask for reasonable traffic (EOX, PDOK, Bayern, ČÚZK):
// personal use, a low daily cap.
const openData = (provider: string, typicalTileBytes: number): OfflinePolicy => ({
  provider,
  allowed: true,
  get reason() {
    return t('offline.policy.openData')
  },
  dailyLimit: 20_000,
  typicalTileBytes,
})
const openDataCareful = (provider: string, typicalTileBytes: number, dailyLimit = 10_000): OfflinePolicy => ({
  provider,
  allowed: true,
  personalUse: true,
  get reason() {
    return t('offline.policy.openDataCareful')
  },
  dailyLimit,
  typicalTileBytes,
})

export const OFFLINE_POLICIES: Readonly<Record<string, OfflinePolicy>> = {
  mapterhorn: {
    provider: 'mapterhorn',
    allowed: true,
    get reason() {
      return t('offline.policy.mapterhorn')
    },
    dailyLimit: 20_000,
    typicalTileBytes: 150_000,
  },
  'aws-terrarium': {
    provider: 'aws',
    allowed: true,
    get reason() {
      return t('offline.policy.aws')
    },
    typicalTileBytes: 105_000,
  },
  'ign-ortho': ign(16_000),
  'ign-plan': ign(45_000),
  swisstopo: swisstopo(20_000),
  'swisstopo-carte': swisstopo(30_000),
  'arcgis-world-imagery': {
    provider: 'esri',
    allowed: false,
    get reason() {
      return t('offline.policy.esri')
    },
    typicalTileBytes: 14_000,
  },
  // CC BY 4.0 (the 2016 layer); EOX's FAQ advises caching tiles on the device, and asks for reasonable traffic, spread out
  'eox-s2cloudless': openDataCareful('eox', 8_000, 5_000),
  // Spain (CC BY 4.0, « No se aplican condiciones de acceso y uso »), NRW (Datenlizenz Deutschland – Zero: « ohne Einschränkungen oder
  // Bedingungen »), Luxembourg (CC0): no condition of use
  'pnoa-es': openData('pnoa', 15_000),
  'mtn-es': openData('pnoa', 22_000),
  'nrw-dop': openData('nrw', 25_000),
  'lu-ortho': openData('lu', 25_000),
  'bayern-dop': openDataCareful('bayern', 30_000),
  'cuzk-ortofoto': openDataCareful('cuzk', 30_000),
  'pdok-luchtfoto': openDataCareful('pdok', 18_000),
  // CC BY 4.0, and basemap.at itself offers offline products and points to downloaders
  'basemap-at': {
    provider: 'basemap-at',
    allowed: true,
    get reason() {
      return t('offline.policy.basemapAt')
    },
    dailyLimit: 20_000,
    typicalTileBytes: 15_000,
  },
  // Public Data License 1.0 allows copying; no rule on bulk downloads is published: personal use, short corridor
  'gsi-photo': {
    provider: 'gsi',
    allowed: true,
    personalUse: true,
    get reason() {
      return t('offline.policy.gsi')
    },
    dailyLimit: 10_000,
    typicalTileBytes: 15_000,
  },
  // public domain (NAIP) over the States, but the 10 m SPOT imagery of Alaska is viewable only (licence): caution, personal use
  'usgs-imagery': {
    provider: 'usgs',
    allowed: true,
    personalUse: true,
    get reason() {
      return t('offline.policy.usgs')
    },
    dailyLimit: 10_000,
    typicalTileBytes: 22_000,
  },
  opentopomap: {
    provider: 'opentopomap',
    allowed: true,
    personalUse: true,
    get reason() {
      return t('offline.policy.opentopomap')
    },
    dailyLimit: 2_000,
    typicalTileBytes: 30_000,
  },
}

/** The rules of a source; a dated one (`ign-ortho@ign:2020`, `datedImagerySource`) follows its provider's source. */
export function offlinePolicy(sourceId: string): OfflinePolicy {
  return (
    OFFLINE_POLICIES[sourceId.split('@')[0]] ?? {
      provider: sourceId,
      allowed: false,
      get reason() {
        return t('offline.policy.unknown')
      },
      typicalTileBytes: 30_000,
    }
  )
}
