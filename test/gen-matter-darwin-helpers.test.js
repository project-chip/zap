/**
 *
 *    Copyright (c) 2026 Silicon Labs
 *
 *    Licensed under the Apache License, Version 2.0 (the "License");
 *    you may not use this file except in compliance with the License.
 *    You may obtain a copy of the License at
 *
 *        http://www.apache.org/licenses/LICENSE-2.0
 *
 *    Unless required by applicable law or agreed to in writing, software
 *    distributed under the License is distributed on an "AS IS" BASIS,
 *    WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 *    See the License for the specific language governing permissions and
 *    limitations under the License.
 *
 *
 * @jest-environment node
 */

const path = require('path')
const genEngine = require('../src-electron/generator/generation-engine')
const env = require('../src-electron/util/env')
const dbApi = require('../src-electron/db/db-api')
const querySession = require('../src-electron/db/query-session')
const zclLoader = require('../src-electron/zcl/zcl-loader')
const importJs = require('../src-electron/importexport/import')
const overridable = require('../src-electron/generator/overridable.js')
const matterOverride = require('../src-electron/generator/matter/app/zap-templates/common/override.js')
const testUtil = require('./test-util')
const darwinHelper = require('../src-electron/generator/matter/darwin/Framework/CHIP/templates/helper')
const darwinToolHelper = require('../src-electron/generator/matter/darwin-framework-tool/templates/helper')

const templateJson = path.join(
  __dirname,
  'gen-template/matter-darwin-helpers/templates.json'
)
const availabilityFile = path.join(
  __dirname,
  'gen-template/matter-darwin-helpers/availability.yaml'
)

let db
let zclPackageId

// Minimal helper context: enough of a template context for the helpers that
// query the database or read the availability resource.
function makeContext(extra = {}) {
  return {
    global: {
      db: db,
      zclPackageIds: [zclPackageId],
      resource: (key) => (key == 'availability-data' ? availabilityFile : null),
      overridable: {
        ...overridable,
        // Same fallback behavior as the template engine's override wrapper.
        atomicType: (atomic) => {
          try {
            return matterOverride.atomicType(atomic)
          } catch {
            return overridable.atomicType(atomic)
          }
        }
      },
      templatePath: 'unit-test.zapt'
    },
    ...extra
  }
}

function opts(hash = {}) {
  return { hash: hash, loc: { start: { line: 1 } } }
}

const allOses = 'ios(16.4), macos(13.3), tvos(16.4), watchos(9.4)'

beforeAll(async () => {
  env.setDevelopmentEnv()
  let file = env.sqliteTestFile('gen-matter-darwin-helpers')
  db = await dbApi.initDatabaseAndLoadSchema(
    file,
    env.schemaFile(),
    env.zapVersion()
  )
  let ctx = await zclLoader.loadZcl(db, env.builtinMatterZclMetafile())
  zclPackageId = ctx.packageId
}, testUtil.timeout.medium())

afterAll(() => dbApi.closeDatabase(db), testUtil.timeout.short())

// The helper caches the availability data on first use, so the "resource is
// missing" case has to run before anything has loaded the fixture.
test('Availability data resource must be declared by the template', () => {
  let noResource = { global: { resource: () => null } }
  expect(() => darwinHelper.oldName.call(noResource, 'OnOff', opts())).toThrow(
    /availability-data not found/
  )
})

test(
  'Darwin helpers generate Objective C names and availability',
  async () => {
    let templateContext = await genEngine.loadTemplates(db, templateJson)
    expect(templateContext.templateData.name).toEqual(
      'Matter darwin helper test templates'
    )
    let sessionId = await querySession.createBlankSession(db)
    await importJs.importDataFromFile(db, testUtil.matterTestFile.matterTest, {
      sessionId: sessionId
    })
    let genResult = await genEngine.generate(
      db,
      sessionId,
      templateContext.packageId,
      {},
      { disableDeprecationWarnings: true }
    )
    expect(genResult.hasErrors).toEqual(false)

    let objc = genResult.content['objc.out']
    expect(objc).toContain(
      'ATTR DeviceTypeList type=NSArray * _Nonnull class=NSArray<MTRDescriptorClusterDeviceTypeStruct *> getter=deviceTypeList method=deviceTypeList'
    )
    expect(objc).toContain(
      'ATTR TagList type=NSArray * _Nullable class=NSArray<MTRDataTypeSemanticTagStruct *>'
    )
    expect(objc).toContain(
      'ATTR ServerList type=NSArray * _Nonnull class=NSArray<NSNumber *>'
    )
    expect(objc).toContain(
      'ATTR FeatureMap type=NSNumber * _Nonnull class=NSNumber'
    )
    expect(objc).toContain('FIELD DeviceType property=deviceType')
    expect(objc).toContain('NUMBER OnTime unsignedShort lower=unsignedShort')
    expect(objc).toContain('ENUM IdentifyIdentifyType => MTRIdentifyType')
    expect(objc).toContain('ITEM VisibleLED => VisibleLED')

    let availability = genResult.content['availability.out']
    expect(availability).toContain(
      `CLUSTER OnOff compat=OnOffOld availability=MTR_AVAILABLE(${allOses}) swift=@available(iOS 16.4, macOS 13.3, tvOS 16.4, watchOS 9.4, *)`
    )
    expect(availability).toContain(
      `ATTR OnOff compat=OldOnOffAttr availability=MTR_AVAILABLE(${allOses}) supported=true provisional=false`
    )
    expect(availability).toContain(
      `COMMAND Toggle compat=OldToggle availability=MTR_AVAILABLE(${allOses})`
    )
    expect(availability).toContain('KEPT OnOff')
  },
  testUtil.timeout.long()
)

describe('Name helpers', () => {
  test.each([
    ['SomeValue', 'someValue'],
    ['description', 'descriptionString'],
    ['URL', 'url'],
    ['TLVs', 'tlvs'],
    ['IPAddress', 'ipAddress'],
    ['OnOff', 'onOff']
  ])('asStructPropertyName(%s)', (input, expected) => {
    expect(darwinHelper.asStructPropertyName(input)).toEqual(expected)
  })

  test.each([
    ['NewValue', 'getNewValue'],
    ['count', 'get' + 'Count'],
    ['SomeValue', 'someValue']
  ])('asGetterName(%s)', (input, expected) => {
    expect(darwinHelper.asGetterName(input)).toEqual(expected)
  })

  test.each([
    ['SomeCommand', 'someCommand'],
    ['URL', 'url'],
    ['IPAddress', 'ipAddress']
  ])('asMethodName(%s)', (input, expected) => {
    expect(darwinHelper.asMethodName(input)).toEqual(expected)
  })

  test('objCEnumName strips repeated cluster names and Enum suffix', () => {
    let options = opts({})
    expect(darwinHelper.objCEnumName('Globals', 'FooEnum', options)).toEqual(
      'MTRDataTypeFooEnum'
    )
    expect(
      darwinHelper.objCEnumName('Identify', 'IdentifyIdentifyTypeEnum', options)
    ).toEqual('MTRIdentifyType')
    expect(
      darwinHelper.objCEnumName('Door Lock', 'DlStatus', {
        hash: { preserveAcronyms: true }
      })
    ).toEqual('MTRDoorLockDlStatus')
  })

  test('objCEnumItemLabel handles acronyms and punctuation', () => {
    expect(
      darwinHelper.objCEnumItemLabel.call(
        makeContext(),
        'WEP-PERSONAL',
        opts({ preserveAcronyms: true })
      )
    ).toEqual('WEPPersonal')
    expect(darwinHelper.objCEnumItemLabel('UNKNOWN', opts())).toEqual('UNKNOWN')
    expect(darwinHelper.objCEnumItemLabel('A.B:C', opts())).toEqual('ABC')
    expect(darwinHelper.objCEnumItemLabel('WEP-PERSONAL', opts())).toEqual(
      'WepPersonal'
    )
  })

  test('compat remapping returns the pre-rename name when known', () => {
    let ctx = makeContext()
    expect(
      darwinHelper.compatClusterNameRemapping.call(ctx, 'On/Off', opts())
    ).toEqual('OnOffOld')
    expect(
      darwinHelper.compatClusterNameRemapping.call(ctx, 'Descriptor', opts())
    ).toEqual('Descriptor')
    expect(
      darwinHelper.compatAttributeNameRemapping.call(
        ctx,
        'On/Off',
        'OnOff',
        opts()
      )
    ).toEqual('OldOnOffAttr')
    expect(
      darwinHelper.compatAttributeNameRemapping.call(
        ctx,
        'On/Off',
        'OnTime',
        opts()
      )
    ).toEqual('OnTime')
    expect(
      darwinHelper.compatCommandNameRemapping.call(
        ctx,
        'On/Off',
        'Toggle',
        opts()
      )
    ).toEqual('OldToggle')
    expect(
      darwinHelper.compatCommandNameRemapping.call(ctx, 'On/Off', 'Off', opts())
    ).toEqual('Off')
  })

  test('commandHasRequiredField and hasArguments', () => {
    expect(
      darwinHelper.commandHasRequiredField({
        arguments: [{ isOptional: true }, { isOptional: false }]
      })
    ).toBe(true)
    expect(
      darwinHelper.commandHasRequiredField({
        arguments: [{ isOptional: true }]
      })
    ).toBe(false)
    expect(darwinHelper.hasArguments.call({ arguments: [1] })).toBe(true)
    expect(darwinHelper.hasArguments.call({ arguments: [] })).toBe(false)
    expect(darwinToolHelper.hasArguments.call({ arguments: [1] })).toBe(true)
    expect(darwinToolHelper.hasArguments.call({ arguments: [] })).toBe(false)
    expect(darwinToolHelper.meta.alias).toContain(
      'darwin-framework-tool-helper'
    )
    expect(darwinHelper.meta.alias).toContain('darwin-chip-helper')
  })
})

describe('Boolean logic helpers', () => {
  test('and / or / not', () => {
    expect(darwinHelper.and(true, 1, opts())).toBeTruthy()
    expect(darwinHelper.and(true, 0, opts())).toBeFalsy()
    expect(darwinHelper.or(false, 0, opts())).toBeFalsy()
    expect(darwinHelper.or(false, 1, opts())).toBeTruthy()
    expect(darwinHelper.not(false)).toBe(true)
  })

  test('Synchronous helpers refuse promises', () => {
    let p = Promise.resolve(true)
    expect(() => darwinHelper.and(p, opts())).toThrow(/async_if\/async_and/)
    expect(() => darwinHelper.or(p, opts())).toThrow(/async_if\/async_or/)
    expect(() => darwinHelper.not(p)).toThrow(/async_if\/async_not/)
  })

  test('async_and / async_or / async_not', async () => {
    let t = Promise.resolve(true)
    let f = Promise.resolve(false)
    expect(await darwinHelper.async_and(t, true, opts())).toBe(true)
    expect(await darwinHelper.async_and(t, f, opts())).toBe(false)
    expect(await darwinHelper.async_or(f, f, opts())).toBe(false)
    expect(await darwinHelper.async_or(f, t, opts())).toBe(true)
    expect(await darwinHelper.async_not(t)).toBe(false)
    expect(await darwinHelper.async_not(false)).toBe(true)
  })

  test('async_if picks the matching block', async () => {
    let options = { fn: () => 'then', inverse: () => 'else' }
    expect(await darwinHelper.async_if(Promise.resolve(true), options)).toEqual(
      'then'
    )
    expect(await darwinHelper.async_if(Promise.resolve(0), options)).toEqual(
      'else'
    )
  })
})

describe('Objective C type helpers', () => {
  test('asObjectiveCBasicType', () => {
    expect(
      darwinHelper.asObjectiveCBasicType.call({}, 'octet_string', opts())
    ).toEqual('NSData *')
    expect(
      darwinHelper.asObjectiveCBasicType.call(
        {},
        'octet_string',
        opts({ is_mutable: true })
      )
    ).toEqual('NSMutableData *')
    expect(
      darwinHelper.asObjectiveCBasicType.call({}, 'char_string', opts())
    ).toEqual('NSString *')
    expect(
      darwinHelper.asObjectiveCBasicType.call(
        {},
        'char_string',
        opts({ is_mutable: true })
      )
    ).toEqual('NSMutableString *')
    expect(
      darwinHelper.asObjectiveCBasicType.call(
        { chipType: 'uint16_t' },
        'int16u',
        opts()
      )
    ).toEqual('uint16_t')
  })

  test.each([
    ['boolean', 'bool'],
    ['int8u', 'unsignedChar'],
    ['int16u', 'unsignedShort'],
    ['int32u', 'unsignedInt'],
    ['int64u', 'unsignedLongLong'],
    ['int8s', 'char'],
    ['int16s', 'short'],
    ['int32s', 'int'],
    ['int64s', 'longLong'],
    ['single', 'float'],
    ['double', 'double']
  ])('asObjectiveCNumberType(%s) lower-cased', async (type, expected) => {
    let result = await darwinHelper.asObjectiveCNumberType.call(
      makeContext(),
      'label',
      type,
      true
    )
    expect(result).toEqual(expected)
    let upper = await darwinHelper.asObjectiveCNumberType.call(
      makeContext({ clusterId: 6 }),
      'label',
      type,
      false
    )
    expect(upper).toEqual(expected[0].toUpperCase() + expected.substring(1))
  })

  test('asObjectiveCNumberType uses the cluster reference when present', async () => {
    let result = await darwinHelper.asObjectiveCNumberType.call(
      makeContext({ clusterRef: 1 }),
      'label',
      'int8u'
    )
    expect(result).toEqual('UnsignedChar')
  })

  test('asObjectiveCNumberType logs unsupported types', async () => {
    let log = jest.spyOn(console, 'log').mockImplementation(() => {})
    let result = await darwinHelper.asObjectiveCNumberType.call(
      makeContext(),
      'weird',
      'octet_string'
    )
    expect(result).toBeUndefined()
    expect(log.mock.calls[0][0]).toMatch(/weird: Unhandled underlying type/)
    log.mockRestore()
  })

  test('asObjectiveCClass for plain, string and list types', async () => {
    let ctx = makeContext()
    let call = (type, cluster, hash, thisCtx = ctx) =>
      darwinHelper.asObjectiveCClass.call(thisCtx, type, cluster, opts(hash))
    expect(await call('int8u', 'Descriptor')).toEqual('NSNumber')
    expect(await call('octet_string', 'Descriptor')).toEqual('NSData')
    expect(await call('char_string', 'Descriptor')).toEqual('NSString')
    expect(await call('int8u', 'Descriptor', { forceList: true })).toEqual(
      'NSArray'
    )
    expect(
      await call('int8u', 'Descriptor', {
        forceList: true,
        forceNotList: true
      })
    ).toEqual('NSNumber')
    expect(
      await call(
        'int8u',
        'Descriptor',
        { stronglyTypedArrays: true },
        makeContext({ isArray: true })
      )
    ).toEqual('NSArray<NSNumber *>')
    expect(
      await call('int8u', 'Descriptor', {}, makeContext({ entryType: 'int8u' }))
    ).toEqual('NSArray')
  })

  test('asObjectiveCClass for structs', async () => {
    let ctx = makeContext()
    let call = (type, cluster, hash) =>
      darwinHelper.asObjectiveCClass.call(ctx, type, cluster, opts(hash))
    // Cluster-specific struct.
    expect(await call('DeviceTypeStruct', 'Descriptor')).toEqual(
      'MTRDescriptorClusterDeviceTypeStruct'
    )
    expect(
      await call('DeviceTypeStruct', 'Descriptor', {
        structTypePrefix: 'Foo',
        preserveAcronyms: false
      })
    ).toEqual('FooDescriptorClusterDeviceTypeStruct')
    // Global struct.
    expect(await call('SemanticTagStruct', 'Descriptor')).toEqual(
      'MTRDataTypeSemanticTagStruct'
    )
    expect(
      await call('SemanticTagStruct', 'Descriptor', { structTypePrefix: 'Foo' })
    ).toEqual('FooDataTypeSemanticTagStruct')
    // Unknown (backwards compat) cluster name falls back to a lookup by name.
    expect(await call('DeviceTypeStruct', 'Old Descriptor Name')).toEqual(
      'MTROldDescriptorNameClusterDeviceTypeStruct'
    )
    // Compat remapping renames both the cluster and the struct.
    expect(
      await call('ApplicationStruct', 'Application Basic', {
        compatRemapClusterName: true
      })
    ).toEqual('MTRAppBasicOldClusterApplicationInfo')
    expect(
      await call('DeviceTypeStruct', 'Descriptor', {
        compatRemapClusterName: true
      })
    ).toEqual('MTRDescriptorClusterDeviceTypeStruct')
  })

  test('asObjectiveCType adds nullability', async () => {
    let call = (thisCtx) =>
      darwinHelper.asObjectiveCType.call(thisCtx, 'int8u', 'Descriptor', opts())
    expect(await call(makeContext())).toEqual('NSNumber * _Nonnull')
    expect(await call(makeContext({ isNullable: true }))).toEqual(
      'NSNumber * _Nullable'
    )
    expect(await call(makeContext({ isOptional: true }))).toEqual(
      'NSNumber * _Nullable'
    )
  })

  test('asTypedExpressionFromObjectiveC', async () => {
    let ctx = makeContext({
      variables: { tests: [{ name: 'myVar', type: 'int16u' }] }
    })
    let call = (value, type) =>
      darwinHelper.asTypedExpressionFromObjectiveC.call(ctx, value, type)
    expect(await call('5', 'int8u')).toEqual('5U')
    expect(await call(undefined, 'int8u')).toBeUndefined()
    expect(await call('someName', 'int8u')).toEqual('someName')
    expect(await call('( 3 + 4UL ) * myVar', 'int32u')).toEqual(
      '( 3UL + 4UL ) * [myVar unsignedShortValue]'
    )
  })
})

describe('Availability lookups', () => {
  let ctx
  beforeAll(() => {
    ctx = makeContext()
  })

  test.each([
    [{}, 'clusters', 'OnOff', 'OnOffOld'],
    [{ attribute: 'OnOff' }, 'attributes', 'OnOff', 'OldOnOffAttr'],
    [{ command: 'Toggle' }, 'commands', 'OnOff', 'OldToggle'],
    [{ command: 'Toggle', commandField: 'Mode' }, 'x', 'OnOff', 'OldMode'],
    [{ event: 'Ev' }, 'x', 'OnOff', 'OldEv'],
    [{ event: 'Ev', eventField: 'Field' }, 'x', 'OnOff', 'OldField'],
    [{ struct: 'BarStruct' }, 'x', 'OnOff', 'OldBar'],
    [{ struct: 'BarStruct', structField: 'x' }, 'x', 'OnOff', 'OldX'],
    [{ enum: 'EffectEnum' }, 'x', 'OnOff', 'OldEffectEnum'],
    [{ enum: 'EffectEnum', enumValue: 'Fade' }, 'x', 'OnOff', 'OldFade'],
    [{ bitmap: 'Features' }, 'x', 'OnOff', 'OldFeatures'],
    [
      { bitmap: 'Features', bitmapValue: 'Lighting' },
      'x',
      'OnOff',
      'OldLighting'
    ],
    [{ api: 'SomeApi' }, 'x', '', 'OldApi'],
    [{ globalAttribute: 'ClusterRevision' }, 'x', '', 'OldRevision'],
    [{ deviceType: 'Light' }, 'x', '', 'OldLight']
  ])('oldName %j', (hash, _label, cluster, expected) => {
    expect(darwinHelper.oldName.call(ctx, cluster, opts(hash))).toEqual(
      expected
    )
    expect(darwinHelper.hasOldName.call(ctx, cluster, opts(hash))).toBe(true)
  })

  test('oldName is undefined when nothing was renamed', () => {
    expect(
      darwinHelper.oldName.call(ctx, 'OnOff', opts({ attribute: 'OnTime' }))
    ).toBeUndefined()
    expect(
      darwinHelper.hasOldName.call(ctx, 'OnOff', opts({ attribute: 'OnTime' }))
    ).toBe(false)
  })

  test('A rename mentioned by two releases is an error', () => {
    expect(() => darwinHelper.oldName.call(ctx, 'DupRename', opts())).toThrow(
      /Found two releases matching path/
    )
  })

  test('hasRenamedFields', () => {
    let has = (cluster, hash) =>
      darwinHelper.hasRenamedFields.call(ctx, cluster, opts(hash))
    expect(has('OnOff', { struct: 'BarStruct' })).toBe(true)
    expect(has('OnOff', { event: 'Ev' })).toBe(true)
    expect(has('OnOff', { command: 'Toggle' })).toBe(true)
    expect(has('OnOff', { enum: 'EffectEnum' })).toBe(true)
    expect(has('OnOff', { bitmap: 'Features' })).toBe(true)
    expect(has('Descriptor', { struct: 'DeviceTypeStruct' })).toBe(false)
    expect(() => has('OnOff', { attribute: 'OnOff' })).toThrow(
      /non-container object/
    )
  })

  test('wasIntroducedBeforeRelease', () => {
    let before = (release, hash, cluster = 'OnOff') =>
      darwinHelper.wasIntroducedBeforeRelease.call(
        ctx,
        release,
        cluster,
        opts(hash)
      )
    expect(before('R2', { attribute: 'OnOff' })).toBe(true)
    expect(before('R1', { attribute: 'OnOff' })).toBe(false)
    expect(before('R1', { attribute: 'NewAttr' })).toBe(false)
    expect(before('R2', { attribute: 'NotThereAtAll' })).toBe(false)
    expect(() => before('R99', {})).toThrow(/Invalid release name: R99/)
  })

  test('wasRemoved checks the element and its ancestors', () => {
    let removed = (cluster, hash) =>
      darwinHelper.wasRemoved.call(ctx, cluster, opts(hash))
    expect(removed('OnOff', { attribute: 'RemovedAttr' })).toBe(true)
    expect(removed('OnOff', { attribute: 'OnOff' })).toBe(false)
    expect(removed('', { api: 'SomeApi' })).toBe(false)
  })

  test.each([
    [{ attribute: 'OnOff' }, true],
    [{ attribute: 'RemovedAttr' }, false],
    [{ command: 'Toggle', commandField: 'Mode' }, true],
    [{ event: 'Ev', eventField: 'Field' }, true],
    [{ struct: 'BarStruct', structField: 'x' }, true],
    [{ enum: 'EffectEnum', enumValue: 'Fade' }, true],
    [{ bitmap: 'Features', bitmapValue: 'Lighting' }, true],
    [{ event: 'Ev' }, true],
    [{ struct: 'BarStruct' }, true],
    [{ enum: 'EffectEnum' }, true],
    [{ bitmap: 'Features' }, true]
  ])('isSupported OnOff %j', (hash, expected) => {
    expect(darwinHelper.isSupported.call(ctx, 'OnOff', opts(hash))).toBe(
      expected
    )
  })

  test('isSupported for unscoped elements', () => {
    let supported = (hash) => darwinHelper.isSupported.call(ctx, '', opts(hash))
    expect(supported({ api: 'SomeApi' })).toBe(true)
    expect(supported({ globalAttribute: 'ClusterRevision' })).toBe(true)
    expect(supported({ deviceType: 'Light' })).toBe(true)
  })

  test('isSupported depends on deprecation of the container', () => {
    let supported = (cluster, hash) =>
      darwinHelper.isSupported.call(ctx, cluster, opts(hash))
    // Introduced before the cluster was deprecated.
    expect(supported('DepCluster', { attribute: 'EarlyAttr' })).toBe(true)
    // Introduced in the release that deprecated the cluster.
    expect(supported('DepCluster', { attribute: 'LateAttr' })).toBe(false)
    // No introduction at all.
    expect(supported('DepCluster', { attribute: 'Unlisted' })).toBe(false)
    expect(supported('DepCluster', {})).toBe(true)
  })

  test('isProvisional', () => {
    let provisional = (cluster, hash) =>
      darwinHelper.isProvisional.call(ctx, cluster, opts(hash))
    // Never introduced.
    expect(provisional('OnOff', { attribute: 'Unlisted' })).toBe(true)
    // Introduced and not marked provisional.
    expect(provisional('OnOff', { attribute: 'OnOff' })).toBe(false)
    // Introduced before being marked provisional.
    expect(provisional('OnOff', { attribute: 'ProvAttr' })).toBe(true)
    // The provisional cluster, and attributes introduced before/with it.
    expect(provisional('ProvCluster', {})).toBe(true)
    expect(provisional('ProvCluster', { attribute: 'Whole' })).toBe(true)
    expect(provisional('ProvCluster', { attribute: 'Part' })).toBe(false)
    // Provisional global attribute.
    expect(provisional('OnOff', { attribute: 'GlobalProv' })).toBe(true)
    // Ids only mentioned under "ids".
    expect(provisional('IdOnlyCluster', {})).toBe(true)
    expect(provisional('IdOnlyCluster', { isForIds: true })).toBe(false)
    expect(provisional('Missing', { isForIds: true })).toBe(true)
  })

  describe('availability and swiftAvailability', () => {
    let objc = (cluster, hash) =>
      darwinHelper.availability.call(ctx, cluster, opts(hash))
    let swift = (cluster, hash) =>
      darwinHelper.swiftAvailability.call(ctx, cluster, opts(hash))

    test('introduced elements', async () => {
      expect(await objc('OnOff', {})).toEqual(`MTR_AVAILABLE(${allOses})`)
      expect(await swift('OnOff', { attribute: 'OnOff' })).toEqual(
        '@available(iOS 16.4, macOS 13.3, tvOS 16.4, watchOS 9.4, *)'
      )
    })

    test('minimalRelease raises the introduction', async () => {
      expect(
        await objc('OnOff', { attribute: 'OnOff', minimalRelease: 'R2' })
      ).toEqual(
        'MTR_AVAILABLE(ios(17.0), macos(14.0), tvos(17.0), watchos(10.0))'
      )
      expect(
        await objc('OnOff', { attribute: 'NewAttr', minimalRelease: 'R1' })
      ).toEqual(
        'MTR_AVAILABLE(ios(17.0), macos(14.0), tvos(17.0), watchos(10.0))'
      )
      await expect(
        objc('OnOff', { attribute: 'OnOff', minimalRelease: 'R99' })
      ).rejects.toThrow(/Invalid release name: R99/)
    })

    test('ids and command payloads are looked up in their own sections', async () => {
      expect(await objc('IdOnlyCluster', { isForIds: true })).toEqual(
        `MTR_AVAILABLE(${allOses})`
      )
      expect(await objc('OnOff', { isForIds: true })).toEqual(
        `MTR_AVAILABLE(${allOses})`
      )
      expect(
        await objc('OnOff', {
          command: 'PayloadOnly',
          isForCommandPayload: true
        })
      ).toEqual(`MTR_AVAILABLE(${allOses})`)
      expect(
        await objc('OnOff', { command: 'Toggle', isForCommandPayload: true })
      ).toEqual(`MTR_AVAILABLE(${allOses})`)
    })

    test('future releases', async () => {
      expect(await objc('OnOff', { attribute: 'FutureAttr' })).toEqual(
        'MTR_NEWLY_AVAILABLE'
      )
      // Swift falls back to the last release that has real version numbers.
      expect(await swift('OnOff', { attribute: 'FutureAttr' })).toEqual(
        '@available(iOS 17.0, macOS 14.0, tvOS 17.0, watchOS 10.0, *)'
      )
    })

    test('provisional elements', async () => {
      let log = jest.spyOn(console, 'log').mockImplementation(() => {})
      expect(await objc('OnOff', { attribute: 'ProvAttr' })).toEqual(
        'MTR_PROVISIONALLY_AVAILABLE'
      )
      expect(await swift('OnOff', { attribute: 'ProvAttr' })).toMatch(
        /^@available\(iOS, unavailable\)/
      )
      // Provisional and never introduced: no warning needed.
      expect(await objc('OnOff', { attribute: 'ProvOnly' })).toEqual(
        'MTR_PROVISIONALLY_AVAILABLE'
      )
      expect(log).not.toHaveBeenCalled()
      // Neither introduced nor provisional: warn, and treat as provisional.
      expect(await objc('OnOff', { attribute: 'Unlisted' })).toEqual(
        'MTR_PROVISIONALLY_AVAILABLE'
      )
      expect(log.mock.calls[0][0]).toMatch(
        /Missing "introduced" or "provisional"/
      )
      log.mockRestore()
    })

    test('deprecated elements', async () => {
      expect(
        await objc('OnOff', {
          attribute: 'OldAttr',
          deprecationMessage: 'Use X'
        })
      ).toEqual(
        'MTR_DEPRECATED("Use X", ios(16.4, 17.0), macos(13.3, 14.0), tvos(16.4, 17.0), watchos(9.4, 10.0)) NS_SWIFT_UNAVAILABLE("Use X")'
      )
      // Deprecation inherited from the container, without Swift unavailability.
      expect(
        await objc('DepCluster', {
          attribute: 'EarlyAttr',
          deprecationMessage: 'Gone'
        })
      ).toEqual(
        'MTR_DEPRECATED("Gone", ios(16.4, 17.0), macos(13.3, 14.0), tvos(16.4, 17.0), watchos(9.4, 10.0))'
      )
      expect(
        await objc('OnOff', {
          attribute: 'FutureDepAttr',
          deprecationMessage: 'Soon'
        })
      ).toEqual(`MTR_AVAILABLE(${allOses})\nMTR_NEWLY_DEPRECATED("Soon")`)
      await expect(objc('OnOff', { attribute: 'OldAttr' })).rejects.toThrow(
        /Deprecation needs a deprecation message/
      )
      await expect(swift('OnOff', { attribute: 'OldAttr' })).rejects.toThrow(
        /Deprecation not supported for native Swift/
      )
    })

    test('deprecatedRelease sets a minimal deprecation release', async () => {
      // Not otherwise deprecated.
      expect(
        await objc('OnOff', {
          attribute: 'OnOff',
          deprecatedRelease: 'R2',
          deprecationMessage: 'Moved'
        })
      ).toEqual(
        'MTR_DEPRECATED("Moved", ios(16.4, 17.0), macos(13.3, 14.0), tvos(16.4, 17.0), watchos(9.4, 10.0))'
      )
      // Deprecated later than the requested minimum.
      expect(
        await objc('OnOff', {
          attribute: 'OldAttr',
          deprecatedRelease: 'R1',
          deprecationMessage: 'Moved'
        })
      ).toEqual(
        'MTR_DEPRECATED("Moved", ios(16.4, 16.4), macos(13.3, 13.3), tvos(16.4, 16.4), watchos(9.4, 9.4)) NS_SWIFT_UNAVAILABLE("Moved")'
      )
    })

    test('inconsistent data is reported', async () => {
      await expect(
        objc('OnOff', { attribute: 'OrphanAttr', deprecationMessage: 'x' })
      ).rejects.toThrow(/Found deprecation but no introduction/)
      await expect(objc('OnOff', { attribute: 'DupAttr' })).rejects.toThrow(
        /Found two releases matching path/
      )
      await expect(
        objc('OnOff', { attribute: 'MismatchAttr', deprecationMessage: 'x' })
      ).rejects.toThrow(/do not include an OS that introduction versions/)
      await expect(
        objc('OnOff', { attribute: 'IosOnlyAttr', deprecationMessage: 'x' })
      ).rejects.toThrow(/include an OS that introduction versions/)
    })

    test('deprecation message can depend on whether a struct is fabric scoped', async () => {
      let messages = {
        fabricScopedDeprecationMessage: 'fabric scoped',
        nonFabricScopedDeprecationMessage: 'not fabric scoped'
      }
      let withType = (type, extra = {}) =>
        objc('OnOff', { attribute: 'OldAttr', type, ...messages, ...extra })
      expect(await withType('FabricDescriptorStruct')).toContain(
        'MTR_DEPRECATED("fabric scoped"'
      )
      expect(await withType('DeviceTypeStruct')).toContain(
        'MTR_DEPRECATED("not fabric scoped"'
      )
      expect(await withType('NoSuchStruct')).toContain(
        'MTR_DEPRECATED("not fabric scoped"'
      )
      await expect(
        withType('DeviceTypeStruct', { deprecationMessage: 'both' })
      ).rejects.toThrow(/Should not specify deprecationMessage/)
    })
  })
})
