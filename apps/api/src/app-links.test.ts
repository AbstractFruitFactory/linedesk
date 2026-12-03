import { describe, expect, it } from 'vitest'
import { androidAssetLinks, appleAppSiteAssociation } from './app-links.ts'

const print = Array.from({ length: 32 }, () => 'AB').join(':')

describe('appleAppSiteAssociation', () => {
  it('is off without an app', () => {
    expect(appleAppSiteAssociation({})).toBeNull()
    expect(appleAppSiteAssociation({ MOBILE_IOS_APP_IDS: 'not-an-app-id' })).toBeNull()
  })

  it("opens only the start page in the app, and offers the domain's passkeys to it", () => {
    const file = appleAppSiteAssociation({ MOBILE_IOS_APP_IDS: 'ABCDE12345.com.example.app' })!
    expect(file.applinks.details[0]!.appIDs).toEqual(['ABCDE12345.com.example.app'])
    expect(file.applinks.details[0]!.components).toEqual([{ '/': '/' }, { '/': '/app-sign-in/back' }])
    expect(file.webcredentials.apps).toEqual(['ABCDE12345.com.example.app'])
  })
})

describe('androidAssetLinks', () => {
  it('is off without a package and a valid fingerprint', () => {
    expect(androidAssetLinks({})).toBeNull()
    expect(androidAssetLinks({ MOBILE_ANDROID_APP: 'com.example.app' })).toBeNull()
    expect(androidAssetLinks({ MOBILE_ANDROID_APP: 'com.example.app|nope' })).toBeNull()
  })

  it('lists the package with its fingerprints', () => {
    const [entry] = androidAssetLinks({ MOBILE_ANDROID_APP: `com.example.app|${print.toLowerCase()}` })!
    expect(entry!.target).toEqual({
      namespace: 'android_app',
      package_name: 'com.example.app',
      sha256_cert_fingerprints: [print],
    })
  })
})
