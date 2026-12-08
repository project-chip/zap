/**
 *
 *    Copyright (c) 2025 Silicon Labs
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
const queryAccess = require('../src-electron/db/query-access')
const queryZcl = require('../src-electron/db/query-zcl')
const queryPackage = require('../src-electron/db/query-package')
const zclLoader = require('../src-electron/zcl/zcl-loader')
const importJs = require('../src-electron/importexport/import')
const overridable = require('../src-electron/generator/overridable')
const zclHelper = require('../src-electron/generator/helper-zcl')
const testUtil = require('./test-util')

const matterTemplates = path.join(
  __dirname,
  '../src-electron/generator/matter/app/zap-templates'
)
const appHelperPath = path.join(matterTemplates, 'templates/app/helper.js')
const appHelper = require(appHelperPath)
const chipHelper = require(
  path.join(matterTemplates, 'templates/chip/helper.js')
)
const chipListHelper = require(
  path.join(matterTemplates, 'templates/chip/ListHelper.js')
)
const clustersHelper = require(
  path.join(matterTemplates, 'common/ClustersHelper.js')
)
const { Deferred } = require(path.join(matterTemplates, 'common/Deferred.js'))
const chipTypesHelper = require(
  path.join(matterTemplates, 'common/ChipTypesHelper.js')
)
const listHelper = require(path.join(matterTemplates, 'common/ListHelper.js'))
const stringHelper = require(
  path.join(matterTemplates, 'common/StringHelper.js')
)
const partialsHelper = require(path.join(matterTemplates, 'partials/helper.js'))
const accessors = require(
  path.join(matterTemplates, 'common/attributes/Accessors.js')
)
const typeOverride = require(path.join(matterTemplates, 'common/override.js'))

const templateDir = path.join(__dirname, 'gen-template/matter-app-helpers')

let db
let sessionId
let pkgIds
const generated = {}

beforeAll(async () => {
  env.setDevelopmentEnv()
  let file = env.sqliteTestFile('gen-matter-app-helpers')
  db = await dbApi.initDatabaseAndLoadSchema(
    file,
    env.schemaFile(),
    env.zapVersion()
  )
  await zclLoader.loadZcl(db, env.builtinMatterZclMetafile())
  sessionId = await querySession.createBlankSession(db)
  await importJs.importDataFromFile(db, testUtil.matterTestFile.allClusters, {
    sessionId: sessionId
  })
  pkgIds = await queryPackage.getSessionZclPackageIds(db, sessionId)
}, testUtil.timeout.medium())

afterEach(() => jest.restoreAllMocks())

afterAll(() => dbApi.closeDatabase(db), testUtil.timeout.short())

/**
 * Loads a second, independent copy of a module. The app helper keeps module
 * level caches (config data, weak enum list, ...) that are filled on first use
 * from a template resource, so reaching both sides of those caches needs a
 * module registry of its own. This is the documented exception to keeping
 * requires at the top of the file.
 *
 * @param {*} modulePath
 * @returns a freshly loaded module
 */
function loadIsolated(modulePath) {
  let loaded
  jest.isolateModules(() => {
    loaded = require(modulePath)
  })
  return loaded
}

/**
 * Builds a handlebars-like `this` for calling a helper directly.
 *
 * @param {*} extra properties of the iterated item
 * @param {*} resources template resources by key
 * @returns context
 */
function makeContext(extra = {}, resources = {}) {
  return {
    global: {
      db,
      sessionId,
      resource: (key) => (key in resources ? resources[key] : null)
    },
    ...extra
  }
}

/**
 * Options for a block helper: the block renders the name of the current item.
 */
function blockOptions(hash = {}) {
  return {
    hash,
    fn: (c) => `${c.name};`,
    inverse: () => 'EMPTY'
  }
}

/**
 * Options for a conditional helper.
 */
function ifOptions(hash = {}) {
  return {
    hash,
    fn: () => Promise.resolve('FN'),
    inverse: () => Promise.resolve('INVERSE')
  }
}

/**
 * Clusters keeps its data in a singleton, filled by whichever helper asks
 * first. Dropping the results lets the next caller choose the loading mode.
 */
async function resetClusters() {
  const clusters = clustersHelper.ensureClusters(makeContext())
  await clusters.ensurePostProcessingDone()
  clusters.ready = new Deferred()
  clusters.post_processing_ready = new Deferred()
}

async function generate(templateJson) {
  let ctx = await genEngine.loadTemplates(
    db,
    path.join(templateDir, templateJson)
  )
  let genResult = await genEngine.generate(
    db,
    sessionId,
    ctx.packageId,
    {},
    { disableDeprecationWarnings: true }
  )
  expect(genResult.hasErrors).toEqual(false)
  return genResult.content
}

test(
  'Generate with the plain app helper templates',
  async () => {
    generated.plain = await generate('t.json')
    const types = generated.plain['app-helpers.out']
    expect(types).toContain('mei=0xFFF1001F idname=AccessControl')
    // list of structs
    expect(types).toContain(
      'enc=chip::app::DataModel::List<const chip::app::Clusters::AccessControl::Structs::AccessControlEntryStruct::Type>'
    )
    expect(types).toContain(
      'dec=const chip::app::DataModel::DecodableList<chip::app::Clusters::AccessControl::Structs::AccessControlEntryStruct::DecodableType> &'
    )
    // optional list
    expect(types).toContain(
      'enc=chip::Optional<chip::app::DataModel::List<const chip::app::Clusters::AccessControl::Structs::AccessControlExtensionStruct::Type>>'
    )
    // events
    expect(types).toContain(
      'EVENT AccessControlEntryChanged enc=chip::app::Clusters::AccessControl::Events::AccessControlEntryChanged::Type'
    )
    // non-list, non-struct types
    expect(types).toContain(
      'ATTR SubjectsPerAccessControlEntry [int16u] enc=uint16_t dec=uint16_t bare=uint16_t'
    )
    expect(types).toContain('specific=yes')
    expect(types).toContain('hasname=yes hasbogus=no')
    expect(types).toContain('nonzero=yes')
    expect(types).toContain('nonzero=no')
    expect(types).toContain('ATTR_ACCESS ACL write=administer')
    expect(types).toContain(
      'CMD_ACCESS ReviewFabricRestrictions invoke=administer'
    )
    expect(types).toContain(
      'EVENT_ACCESS AccessControlEntryChanged read=administer'
    )
    expect(types).toContain('TIMED LockDoor')

    const iterators = generated.plain['chip-iterators.out']
    expect(iterators).toContain('HAS_SERVER')
    expect(iterators).toContain('HAS_CLIENT')
    expect(iterators).toContain('HAS_ANY')
    expect(iterators).toContain('SERVER Identify server')
    expect(iterators).toContain('response=DefaultSuccess')
    expect(iterators).toContain('SCMDARG IdentifyTime INT16U uint16_t 2')
    expect(iterators).toContain('SRESP AddGroupResponse')
    expect(iterators).toContain('SRESPARG Status ENUM8')
    expect(iterators).toContain(
      'SATTR IdentifyTime callback=Int16u chipType=uint16_t'
    )
    expect(iterators).toContain('BASICGLOBAL IdentifyTime')
    expect(iterators).toContain('NOTBASICGLOBAL GeneratedCommandList')
    expect(iterators).toContain('STRUCTITEM DeviceType devtype_id')
    expect(iterators).toContain('SEVENT')
    expect(iterators).toContain('AVAILABLE TriggerEffect')
    expect(iterators).toContain('SPECIFICSTRUCT ExtensionFieldSet')
    expect(iterators).toContain('SHAREDSTRUCT TargetStruct')
    expect(iterators).toContain('GLOBALRESPONSE CharString chip::CharSpan')
    expect(iterators).toContain('ENDPOINT 0')
    expect(iterators).toContain('ENDPOINTCLUSTER 0 Identify server')
    expect(iterators).toContain('STRONGENUM')
    expect(iterators).toContain('STRONGBITMAP')
    expect(iterators).toContain('COMPLEX')

    // Without config data, the built in cluster lists drive endpoint config.
    const endpointConfig = generated.plain['endpoint_config.h']
    expect(endpointConfig).toContain('chipFuncArrayIdentifyServer')
    expect(endpointConfig).toContain('chipFuncArrayOnOffServer')
    expect(endpointConfig).not.toContain('SHUTDOWN_FUNCTION')
    expect(endpointConfig).toContain('.functions = chipFuncArrayIdentifyServer')
  },
  testUtil.timeout.long()
)

test(
  'Generate with type overrides and config data resources',
  async () => {
    await resetClusters()
    generated.config = await generate('t-config.json')

    const python = generated.config['python-types.out']
    expect(python).toContain(
      'PYATTR CurrentLevel [int8u] py=typing.Union[Nullable, uint] bare=uint default=NullValue bareDefault=0'
    )
    expect(python).toContain(
      'PYATTR OnTransitionTime [int16u] py=typing.Union[None, Nullable, uint]'
    )
    expect(python).toContain(
      'PYATTR RemainingTime [int16u] py=typing.Optional[uint] bare=uint default=None'
    )
    expect(python).toContain(
      'py=typing.List[uint] bare=uint default=field(default_factory=lambda: [])'
    )
    expect(python).toContain('PYATTR Options [LevelControlOptions] py=uint')
    expect(python).toContain('.Enums.MoveMode default=0')
    expect(python).toContain('.Structs.')
    expect(python).toContain('py=str')
    expect(python).toContain('default=""')
    expect(python).toContain('py=int default=0')
    expect(python).toContain('py=typing.Optional[bool]')
    expect(python).toContain('bareDefault=False')

    const literals = generated.config['typed-literals.out']
    expect(literals).toContain('LITERAL int32s=5L')
    expect(literals).toContain('LITERAL int64s=-5LL')
    expect(literals).toContain('LITERAL int8u=5U')
    expect(literals).toContain('LITERAL int16u=5U')
    expect(literals).toContain('LITERAL int32u=5UL')
    expect(literals).toContain('LITERAL int64u=5ULL')
    expect(literals).toContain('LITERAL single_whole=5.0f')
    expect(literals).toContain('LITERAL single_fraction=1.5f')
    expect(literals).toContain('LITERAL double=1.5')
    expect(literals).toContain('LITERAL boolean=1')
    expect(literals).toContain('LITERAL text=hello')
    expect(literals).toContain('EXPRESSION number=5U')
    expect(literals).toContain('EXPRESSION single_token=hello')
    expect(literals).toContain('EXPRESSION sum=static_cast<uint16_t>(a + b)')

    const lists = generated.config['config-lists.out']
    expect(lists).toContain('CONFIG_WEAK ColorMode')
    expect(lists).toContain('CONFIG_NOT_WEAK HueDirection')
    expect(lists).toContain('LEGACY_WEAK StepMode')
    expect(lists).toContain('LEGACY_NOT_WEAK HueDirection')
    expect(lists).toContain('LEGACY_STRUCT TargetStruct')
    expect(lists).toContain('NOT_LEGACY_STRUCT OtherStruct')

    // Cluster lists now come from the config data resource.
    const endpointConfig = generated.config['endpoint_config.h']
    expect(endpointConfig).toContain('chipFuncArrayLevelControlServer')
    expect(endpointConfig).toContain('chipFuncArrayDoorLockServer')
    expect(endpointConfig).toContain('ZAP_CLUSTER_MASK(SHUTDOWN_FUNCTION)')
    expect(endpointConfig).toContain(
      'ZAP_CLUSTER_MASK(PRE_ATTRIBUTE_CHANGED_FUNCTION)'
    )

    // Overridden atomic types are visible through the chip iterators.
    const iterators = generated.config['chip-iterators.out']
    expect(iterators).toContain('SERVER Identify server')
  },
  testUtil.timeout.long()
)

test('Matter atomic type overrides', () => {
  const expected = {
    boolean: 'bool',
    single: 'float',
    double: 'double',
    int40s: 'int64_t',
    int48s: 'int64_t',
    int56s: 'int64_t',
    int64s: 'int64_t',
    int40u: 'uint64_t',
    int48u: 'uint64_t',
    int56u: 'uint64_t',
    int64u: 'uint64_t',
    bitmap64: 'uint64_t',
    action_id: 'chip::ActionId',
    cluster_id: 'chip::ClusterId',
    command_id: 'chip::CommandId',
    event_id: 'chip::EventId',
    fabric_id: 'chip::FabricId',
    field_id: 'chip::FieldId',
    group_id: 'chip::GroupId',
    node_id: 'chip::NodeId',
    transaction_id: 'chip::TransactionId',
    vendor_id: 'chip::VendorId',
    attrib_id: 'chip::AttributeId',
    data_ver: 'chip::DataVersion',
    devtype_id: 'chip::DeviceTypeId',
    endpoint_no: 'chip::EndpointId',
    event_no: 'chip::EventNumber',
    fabric_idx: 'chip::FabricIndex',
    octet_string: 'chip::ByteSpan',
    long_octet_string: 'chip::ByteSpan',
    char_string: 'chip::CharSpan',
    long_char_string: 'chip::CharSpan',
    eui64: 'chip::NodeId',
    percent: 'chip::Percent',
    percent100ths: 'chip::Percent100ths',
    epoch_us: 'uint64_t',
    epoch_s: 'uint32_t',
    utc: 'uint32_t'
  }
  for (const [name, cType] of Object.entries(expected)) {
    expect(typeOverride.atomicType({ name })).toEqual(cType)
  }
  // Anything else is left to the default implementation.
  expect(() => typeOverride.atomicType({ name: 'int8u' })).toThrow()
})

test('Matter basic types behind chip types', () => {
  const expected = {
    'chip::ActionId': 'uint8_t',
    'chip::FabricIndex': 'uint8_t',
    'chip::Percent': 'uint8_t',
    'chip::EndpointId': 'uint16_t',
    'chip::GroupId': 'uint16_t',
    'chip::VendorId': 'uint16_t',
    'chip::Percent100ths': 'uint16_t',
    'chip::Protocols::InteractionModel::Status': 'uint16_t',
    'chip::ClusterId': 'uint32_t',
    'chip::AttributeId': 'uint32_t',
    'chip::FieldId': 'uint32_t',
    'chip::EventId': 'uint32_t',
    'chip::CommandId': 'uint32_t',
    'chip::TransactionId': 'uint32_t',
    'chip::DeviceTypeId': 'uint32_t',
    'chip::StatusCode': 'uint32_t',
    'chip::DataVersion': 'uint32_t',
    'chip::EventNumber': 'uint64_t',
    'chip::FabricId': 'uint64_t',
    'chip::NodeId': 'uint64_t',
    int16_t: 'int16_t',
    'chip::SomethingElse': 'chip::SomethingElse'
  }
  for (const [chipType, basicType] of Object.entries(expected)) {
    expect(chipTypesHelper.asBasicType(chipType)).toEqual(basicType)
  }
})

test('Matter string, list, partial and list entry helpers', () => {
  expect(stringHelper.isString('char_string')).toBeTruthy()
  expect(stringHelper.isString('LONG_OCTET_STRING')).toBeTruthy()
  expect(stringHelper.isString('int8u')).toBeFalsy()
  expect(stringHelper.isCharString('long_char_string')).toBeTruthy()
  expect(stringHelper.isCharString('octet_string')).toBeFalsy()
  expect(stringHelper.isOctetString('octet_string')).toBeTruthy()
  expect(stringHelper.isOctetString('char_string')).toBeFalsy()
  expect(stringHelper.isShortString('CHAR_STRING')).toBeTruthy()
  expect(stringHelper.isShortString('long_char_string')).toBeFalsy()
  expect(stringHelper.isLongString('long_octet_string')).toBeTruthy()
  expect(stringHelper.isLongString('octet_string')).toBeFalsy()

  expect(listHelper.isList('array')).toBeTruthy()
  expect(listHelper.isList('ARRAY')).toBeTruthy()
  expect(listHelper.isList('int8u')).toBeFalsy()

  expect(partialsHelper.pad('ab', 5)).toEqual('ab   ')
  expect(partialsHelper.pad('ab', 5, '-')).toEqual('ab---')
  // The last argument is the handlebars options object, which is ignored.
  expect(partialsHelper.concat('a', 1, new String('b'), {})).toEqual('a1b')
  expect(() => partialsHelper.concat('a', { key: 1 }, {})).toThrow(TypeError)

  expect(chipListHelper.asListEntryLength.call({ size: 12 }, {})).toEqual(12)
})

const matterOverridable = {
  ...overridable,
  atomicType: (arg) => {
    try {
      return typeOverride.atomicType(arg)
    } catch {
      return overridable.atomicType(arg)
    }
  }
}

test(
  'Accessor helpers',
  async () => {
    const cluster = makeContext({}, {})
    cluster.global.overridable = matterOverridable
    const attribute = { ...cluster, parent: { name: 'Identify' } }

    expect(accessors.canHaveSimpleAccessors({ isArray: true })).toBeFalsy()
    expect(accessors.canHaveSimpleAccessors({ type: 'array' })).toBeFalsy()
    expect(accessors.canHaveSimpleAccessors({ type: 'EUI64' })).toBeFalsy()
    expect(accessors.canHaveSimpleAccessors({ type: 'int8u' })).toBeTruthy()
    expect(accessors.isUnsupportedType('eui64')).toBeTruthy()
    expect(accessors.isUnsupportedType('int8u')).toBeFalsy()

    expect(
      await accessors.accessorGetterType.call(attribute, {
        type: 'char_string'
      })
    ).toEqual('chip::MutableCharSpan &')
    expect(
      await accessors.accessorGetterType.call(attribute, {
        type: 'long_char_string',
        isNullable: true
      })
    ).toEqual('DataModel::Nullable<chip::MutableCharSpan> &')
    expect(
      await accessors.accessorGetterType.call(attribute, {
        type: 'octet_string'
      })
    ).toEqual('chip::MutableByteSpan &')
    expect(
      await accessors.accessorGetterType.call(attribute, { type: 'int8u' })
    ).toEqual('uint8_t *')
    expect(
      await accessors.accessorGetterType.call(attribute, {
        type: 'int16u',
        isNullable: true
      })
    ).toEqual('DataModel::Nullable<uint16_t> &')

    expect(await accessors.accessorTraitType.call(attribute, 'int24u')).toEqual(
      'OddSizedInteger<3, false>'
    )
    expect(await accessors.accessorTraitType.call(attribute, 'int24s')).toEqual(
      'OddSizedInteger<3, true>'
    )
    expect(await accessors.accessorTraitType.call(attribute, 'int8u')).toEqual(
      'uint8_t'
    )
    expect(await accessors.accessorTraitType.call(attribute, 'int64s')).toEqual(
      'int64_t'
    )
    expect(
      await accessors.accessorTraitType.call(attribute, 'boolean')
    ).toEqual('bool')

    expect(await accessors.typeAsDelimitedMacro.call(cluster, 'int8u')).toEqual(
      'INT8U'
    )
  },
  testUtil.timeout.medium()
)

test('Small pure app helpers', async () => {
  expect(appHelper.asMEI(0xfff1, 5)).toEqual('0xFFF10005')
  expect(appHelper.asMEI(0, 0x1f)).toEqual('0x0000001F')
  expect(appHelper.asLowerCamelCase('hello world')).toEqual('helloWorld')
  expect(
    appHelper.asLowerCamelCase('hello world', { hash: { preserveAcronyms: 1 } })
  ).toEqual('helloWorld')
  expect(appHelper.asUpperCamelCase('hello world')).toEqual('HelloWorld')
  expect(
    appHelper.asUpperCamelCase('hello world', {
      hash: { preserveAcronyms: 1 }
    })
  ).toEqual('HelloWorld')
  expect(appHelper.chip_name_for_id_usage('RFID')).toEqual('Rfid')
  expect(appHelper.chip_name_for_id_usage('On/Off', { hash: {} })).toEqual(
    'OnOff'
  )
  expect(
    appHelper.chip_friendly_endpoint_type_name.call({
      endpointTypeName: 'MA-onofflight'
    })
  ).toEqual('onofflight')
  expect(
    appHelper.chip_friendly_endpoint_type_name.call({
      endpointTypeName: 'Light Bulb'
    })
  ).toEqual('lightBulb')
  expect(appHelper.incrementDepth(2)).toEqual(3)
  expect(appHelper.hasProperty({ a: 1 }, 'a')).toBeTruthy()
  expect(appHelper.hasProperty({ a: 1 }, 'b')).toBeFalsy()
  expect(appHelper.hasSpecificAttributes.call({ count: 6 })).toBeFalsy()
  expect(appHelper.hasSpecificAttributes.call({ count: 7 })).toBeTruthy()

  for (const [value, isNonZero] of [
    [undefined, false],
    ['', false],
    ['0', false],
    ['0x0', false],
    ['0x0000', false],
    ['false', false],
    ['0x01', true],
    ['1', true],
    ['true', true],
    ['abc', true]
  ]) {
    expect(
      await appHelper.if_is_non_zero_default.call({}, value, ifOptions())
    ).toEqual(isNonZero ? 'FN' : 'INVERSE')
  }
})

test('Endpoint config helpers fall back to built in cluster lists', () => {
  // Fresh module, so that no config data was cached by an earlier template.
  const helper = loadIsolated(appHelperPath)
  const noResources = makeContext().global
  const clusterList = [
    {
      clusterName: 'Identify',
      comment: 'Endpoint: 1, Cluster: Identify (server)',
      mask: ['server'],
      functions: 'nullptr',
      clusterId: '0x00000003',
      attributeIndex: 3,
      attributeCount: 4,
      attributeSize: 2,
      eventCount: 0,
      eventIndex: 0,
      commands: []
    },
    {
      clusterName: 'Basic',
      comment: 'Endpoint: 1, Cluster: Basic (client)',
      mask: [],
      functions: 'nullptr',
      clusterId: '0x00000028',
      attributeIndex: 7,
      attributeCount: 1,
      attributeSize: 0,
      eventCount: 2,
      eventIndex: 4,
      commands: [
        {
          mask: ['incoming_server'],
          commandId: 1,
          name: 'A',
          responseId: 2,
          responseName: 'AResponse'
        },
        {
          mask: ['incoming_server'],
          commandId: 3,
          name: 'B',
          responseId: null
        },
        { mask: ['outgoing_client'], commandId: 4, name: 'C', responseId: 5 }
      ]
    },
    {
      clusterName: 'Groups',
      comment: 'Endpoint: 1, Cluster: Groups (server)',
      mask: [],
      functions: 'nullptr',
      clusterId: '0x00000004',
      attributeIndex: 8,
      attributeCount: 1,
      attributeSize: 0,
      eventCount: 0,
      eventIndex: 0,
      commands: []
    },
    {
      clusterName: 'Unlisted',
      comment: 'Endpoint: 1, Cluster: Unlisted (server)',
      mask: [],
      functions: 'nullptr',
      clusterId: '0x0000ffff',
      attributeIndex: 9,
      attributeCount: 1,
      attributeSize: 0,
      eventCount: 0,
      eventIndex: 0,
      commands: []
    }
  ]
  const context = { global: noResources, clusterList }

  const functions = helper.chip_endpoint_generated_functions.call(context)
  expect(functions).toContain('chipFuncArrayIdentifyServer[]')
  expect(functions).toContain('emberAfIdentifyClusterServerInitCallback')
  expect(functions).toContain(
    'MatterIdentifyClusterServerAttributeChangedCallback'
  )
  expect(functions).toContain('chipFuncArrayGroupsServer[]')
  expect(functions).not.toContain('chipFuncArrayBasicServer')
  expect(functions).not.toContain('chipFuncArrayUnlistedServer')
  // A cluster listed twice only gets one function array.
  clusterList.push({ ...clusterList[0] })
  const again = helper.chip_endpoint_generated_functions.call(context)
  expect(again.split('chipFuncArrayIdentifyServer[]').length).toEqual(2)
  clusterList.pop()

  const list = helper.chip_endpoint_cluster_list.call(context, {
    hash: { order: 'eventList, eventCount, mask, functions' }
  })
  expect(list).toContain('.eventList = ZAP_GENERATED_EVENTS_INDEX( 4 )')
  expect(list).toContain('.eventCount = 2')
  expect(list).toContain('.eventList = nullptr')
  expect(list).toContain(
    '.mask = ZAP_CLUSTER_MASK(SERVER) | ZAP_CLUSTER_MASK(INIT_FUNCTION)'
  )
  expect(list).toContain('.mask = 0')
  expect(list).toContain('.functions = chipFuncArrayIdentifyServer')
  expect(list).toContain('.functions = nullptr')

  const defaults = helper.chip_endpoint_cluster_list.call(
    { global: noResources, clusterList: clusterList.slice(1, 2) },
    { hash: { order: '' } }
  )
  expect(defaults).toContain('.clusterId = 0x00000028')
  expect(defaults).toContain(
    '.acceptedCommandList = ZAP_GENERATED_COMMANDS_INDEX( 0 )'
  )
  expect(defaults).toContain(
    '.generatedCommandList = ZAP_GENERATED_COMMANDS_INDEX( 3 )'
  )
  expect(defaults).toContain('.attributes = ZAP_ATTRIBUTE_INDEX(7)')
  expect(defaults).toContain('.attributeCount = 1')
  expect(defaults).toContain('.clusterSize = 0')

  expect(() =>
    helper.chip_endpoint_cluster_list.call(context, {
      hash: { order: 'clusterId, nonsense' }
    })
  ).toThrow("Unknown token 'nonsense' in order optional argument")
  expect(() =>
    helper.chip_endpoint_cluster_list.call(context, {
      hash: { order: 'clusterId,' }
    })
  ).toThrow("Unknown token '' in order optional argument")
})

test('Endpoint config helpers use config data resources', () => {
  const resources = {
    'config-data': path.join(templateDir, 'config-data.yaml')
  }
  // The cluster list is rebuilt for each context, because
  // chip_endpoint_cluster_list adds to the mask of the clusters it is given.
  const doorLockClusters = () => [
    {
      clusterName: 'Door Lock',
      comment: 'Endpoint: 1, Cluster: Door Lock (server)',
      mask: ['server'],
      functions: 'nullptr',
      clusterId: '0x00000101',
      attributeIndex: 0,
      attributeCount: 1,
      attributeSize: 0,
      eventCount: 0,
      eventIndex: 0,
      commands: []
    }
  ]
  const full = loadIsolated(appHelperPath)
  const context = makeContext({ clusterList: doorLockClusters() }, resources)
  const functions = full.chip_endpoint_generated_functions.call(context)
  expect(functions).toContain('MatterDoorLockClusterServerShutdownCallback')
  expect(functions).toContain(
    'MatterDoorLockClusterServerPreAttributeChangedCallback'
  )
  expect(functions).not.toContain('InitCallback')
  const list = full.chip_endpoint_cluster_list.call(context, { hash: {} })
  expect(list).toContain('ZAP_CLUSTER_MASK(SHUTDOWN_FUNCTION)')
  expect(list).toContain('ZAP_CLUSTER_MASK(PRE_ATTRIBUTE_CHANGED_FUNCTION)')
  expect(
    full.isInConfigList.call(context, 'ColorMode', 'WeaklyTypedEnums')
  ).toBe(true)
  expect(full.isInConfigList.call(context, 'Other', 'WeaklyTypedEnums')).toBe(
    false
  )

  // Config data without the optional shutdown list.
  const minimal = loadIsolated(appHelperPath)
  const minimalContext = makeContext(
    { clusterList: doorLockClusters() },
    { 'config-data': path.join(templateDir, 'config-data-minimal.yaml') }
  )
  const minimalFunctions =
    minimal.chip_endpoint_generated_functions.call(minimalContext)
  expect(minimalFunctions).not.toContain('chipFuncArrayDoorLockServer')
  expect(
    minimal.chip_endpoint_cluster_list.call(minimalContext, { hash: {} })
  ).not.toContain('SHUTDOWN_FUNCTION')
})

test('Weak enum and legacy struct lists', () => {
  const builtIn = loadIsolated(appHelperPath)
  const noResources = makeContext()
  expect(builtIn.isWeaklyTypedEnum.call(noResources, 'HueDirection')).toBe(true)
  expect(builtIn.isWeaklyTypedEnum.call(noResources, 'NotAnEnum')).toBe(false)

  const fromResources = loadIsolated(appHelperPath)
  const withResources = makeContext(
    {},
    {
      'weak-enum-list': path.join(templateDir, 'weak-enum-list.yaml'),
      'legacy-struct-list': path.join(templateDir, 'legacy-struct-list.yaml')
    }
  )
  expect(fromResources.isWeaklyTypedEnum.call(withResources, 'StepMode')).toBe(
    true
  )
  expect(
    fromResources.isWeaklyTypedEnum.call(withResources, 'HueDirection')
  ).toBe(false)
  expect(fromResources.isLegacyStruct.call(withResources, 'TargetStruct')).toBe(
    true
  )
  expect(fromResources.isLegacyStruct.call(withResources, 'LabelStruct')).toBe(
    false
  )
})

test('Endpoint config event, command and data version helpers', async () => {
  expect(
    appHelper.chip_endpoint_generated_event_count.call({ eventList: [1, 2] })
  ).toEqual(2)
  const eventList = appHelper.chip_endpoint_generated_event_list.call({
    eventList: [
      { comment: 'Cluster A', eventId: 1, name: 'First' },
      { comment: 'Cluster A', eventId: 2, name: 'Second' },
      { comment: 'Cluster B', eventId: 3, name: 'Third' }
    ]
  })
  expect(eventList).toContain('/* EventList (index=0) */')
  expect(eventList).toContain('/* EventList (index=2) */')
  expect(eventList).toContain('2, /* Second */')
  expect(eventList.split('/* Cluster A */').length).toEqual(2)

  const commandList =
    await appHelper.chip_endpoint_generated_commands_list.call(
      {
        clusterList: [
          {
            comment: 'Cluster A',
            commands: [
              {
                mask: ['incoming_server'],
                commandId: 1,
                name: 'A',
                responseId: 2,
                responseName: 'AResponse'
              },
              {
                mask: ['incoming_server'],
                commandId: 3,
                name: 'B',
                responseId: 2,
                responseName: 'AResponse'
              },
              { mask: ['outgoing_client'], commandId: 4, name: 'C' }
            ]
          },
          { comment: 'Cluster B', commands: [] },
          {
            comment: 'Cluster C',
            commands: [
              {
                mask: ['incoming_server'],
                commandId: 9,
                name: 'D',
                responseId: null
              }
            ]
          }
        ],
        global: makeContext().global
      },
      { hash: {}, fn: (c) => `${c.text}\n`, inverse: () => '' }
    )
  expect(commandList).toContain('AcceptedCommandList (index=0)')
  expect(commandList).toContain('1 /* A */')
  expect(commandList).toContain('GeneratedCommandList (index=3)')
  expect(commandList.split('2 /* AResponse */').length).toEqual(2)
  expect(commandList).toContain('/* Cluster C */')
  expect(commandList).not.toContain('/* Cluster B */')
  expect(commandList).toContain('AcceptedCommandList (index=5)')

  expect(
    appHelper.chip_endpoint_data_version_count.call({
      endpoints: [{ endpointTypeRef: 1 }, { endpointTypeRef: 2 }],
      endpointTypes: [
        { id: 1, clusters: [{ side: 'server' }, { side: 'client' }] },
        { id: 2, clusters: [{ side: 'server' }, { side: 'server' }] }
      ]
    })
  ).toEqual(3)
})

async function clusterId(name) {
  const clusters = await queryZcl.selectAllClusters(db, pkgIds[0])
  return clusters.find((c) => c.name == name).id
}

/**
 * Context of an attribute / argument as the zcl iterators would present it.
 */
function typeContext(extra = {}) {
  const context = makeContext(extra)
  context.global.overridable = matterOverridable
  return context
}

test(
  'Encodable and decodable cluster object types',
  async () => {
    const encode = (type, hash = {}, extra = {}) =>
      appHelper.zapTypeToEncodableClusterObjectType.call(
        typeContext(extra),
        type,
        { hash }
      )
    const decode = (type, hash = {}, extra = {}) =>
      appHelper.zapTypeToDecodableClusterObjectType.call(
        typeContext(extra),
        type,
        { hash }
      )

    // Baseline enums and bitmaps are plain integers.
    expect(await encode('enum8')).toEqual('uint8_t')
    expect(await encode('bitmap16')).toEqual('uint16_t')
    expect(await encode('int8u')).toEqual('uint8_t')
    expect(await encode('node_id')).toEqual('chip::NodeId')

    // Enums, bitmaps and structs live in the namespace of their cluster.
    expect(await encode('HueDirection', { ns: 'Color Control' })).toEqual(
      'chip::app::Clusters::ColorControl::HueDirection'
    )
    expect(await encode('HueDirection')).toEqual('HueDirection')
    expect(await encode('HueDirection', { cluster: 'Color Control' })).toEqual(
      'HueDirection'
    )
    expect(
      await encode('ColorLoopUpdateFlags', { ns: 'Color Control' })
    ).toContain('chip::BitMask<chip::app::Clusters::ColorControl::')
    expect(await encode('ColorLoopUpdateFlags')).toEqual(
      'chip::BitMask<ColorLoopUpdateFlags>'
    )
    expect(
      await encode('TargetStruct', { ns: 'Binding', isArgument: true })
    ).toEqual(
      'const chip::app::Clusters::Binding::Structs::TargetStruct::Type &'
    )
    expect(await decode('TargetStruct')).toEqual(
      'Structs::TargetStruct::DecodableType'
    )
    // A cluster of "" means that the type is shared by several clusters.
    expect(await encode('TargetStruct', { cluster: '' })).toEqual(
      'Structs::TargetStruct::Type'
    )
    expect(await encode('TargetStruct', { ns: 'detail' })).toEqual(
      'detailStructs::TargetStruct::Type'
    )
    // Events
    expect(
      await decode('AccessControlEntryChanged', { ns: 'Access Control' })
    ).toEqual(
      'chip::app::Clusters::AccessControl::Events::AccessControlEntryChanged::DecodableType'
    )
    expect(await encode('AccessControlEntryChanged')).toEqual(
      'Events::AccessControlEntryChanged::Type'
    )

    // Lists, nullables and optionals, with the options that undo them.
    const listOfInts = { isArray: true }
    expect(await encode('int8u', {}, listOfInts)).toEqual(
      'DataModel::List<const uint8_t>'
    )
    expect(await decode('int8u', {}, listOfInts)).toEqual(
      'DataModel::DecodableList<uint8_t>'
    )
    expect(await encode('int8u', { ns: 'Identify' }, listOfInts)).toEqual(
      'chip::app::DataModel::List<const uint8_t>'
    )
    expect(
      await decode('int8u', { ns: 'Identify' }, { entryType: 'int8u' })
    ).toEqual('chip::app::DataModel::DecodableList<uint8_t>')
    expect(await encode('int8u', { forceNotList: true }, listOfInts)).toEqual(
      'uint8_t'
    )
    expect(await encode('int8u', {}, { isNullable: true })).toEqual(
      'DataModel::Nullable<uint8_t>'
    )
    expect(
      await encode('int8u', { ns: 'Identify' }, { isNullable: true })
    ).toEqual('chip::app::DataModel::Nullable<uint8_t>')
    expect(
      await encode('int8u', { forceNotNullable: true }, { isNullable: true })
    ).toEqual('uint8_t')
    expect(await encode('int8u', {}, { isOptional: true })).toEqual(
      'Optional<uint8_t>'
    )
    expect(
      await encode('int8u', { ns: 'Identify' }, { isOptional: true })
    ).toEqual('chip::Optional<uint8_t>')
    expect(
      await encode('int8u', { forceNotOptional: true }, { isOptional: true })
    ).toEqual('uint8_t')
    expect(
      await decode(
        'int8u',
        { isArgument: true },
        { isArray: true, isNullable: true, isOptional: true }
      )
    ).toEqual(
      'const Optional<DataModel::Nullable<DataModel::DecodableList<uint8_t>>> &'
    )
    // An array attribute is described by its entry type.
    expect(await encode('array', {}, { entryType: 'int16u' })).toEqual(
      'DataModel::List<const uint16_t>'
    )

    // The cluster of the iterated item picks the right overload of a name.
    const colorControl = await clusterId('Color Control')
    expect(
      await encode('HueDirection', {}, { clusterId: colorControl })
    ).toEqual('HueDirection')
    expect(
      await encode('HueDirection', {}, { clusterRef: colorControl })
    ).toEqual('HueDirection')
  },
  testUtil.timeout.medium()
)

test(
  'Cluster object type lookup failures',
  async () => {
    const encode = (type, hash) =>
      appHelper.zapTypeToEncodableClusterObjectType.call(typeContext(), type, {
        hash
      })
    await expect(encode('TargetStruct', { cluster: 'Bogus' })).rejects.toThrow(
      'Unable to find struct TargetStruct in cluster Bogus'
    )
    await expect(encode('HueDirection', { cluster: 'Bogus' })).rejects.toThrow(
      'Unable to find enum HueDirection in cluster Bogus'
    )
    await expect(
      encode('ColorLoopUpdateFlags', { cluster: 'Bogus' })
    ).rejects.toThrow(
      'Unable to find bitmap ColorLoopUpdateFlags in cluster Bogus'
    )

    // Types that no cluster claims live in the global namespace.
    const noClusters = jest
      .spyOn(queryZcl, 'selectEnumByNameAndClusterName')
      .mockResolvedValue({ enumClusterCount: 0 })
    expect(await encode('HueDirection', {})).toEqual('Globals::HueDirection')
    expect(await encode('HueDirection', { ns: 'detail' })).toEqual(
      'detailHueDirection'
    )
    expect(await encode('HueDirection', { ns: 'Color Control' })).toEqual(
      'chip::app::Clusters::Globals::HueDirection'
    )
    noClusters.mockRestore()

    // A name that is claimed by several kinds of type is refused.
    jest.spyOn(zclHelper, 'isEnum').mockResolvedValue('enum')
    jest.spyOn(zclHelper, 'isStruct').mockResolvedValue('struct')
    await expect(encode('Whatever', {})).rejects.toMatch(
      /Whatever is ambiguous:[\s\S]*isEnum: true[\s\S]*isStruct: true/
    )
  },
  testUtil.timeout.medium()
)

test(
  'Python cluster object types and defaults',
  async () => {
    const pyType = (type, hash = {}, extra = {}) =>
      appHelper.zapTypeToPythonClusterObjectType.call(
        typeContext(extra),
        type,
        {
          hash
        }
      )
    const pyDefault = (type, hash = {}, extra = {}) =>
      appHelper.getPythonFieldDefault.call(typeContext(extra), type, { hash })

    const expected = {
      enum8: ['uint', '0'],
      bitmap32: ['uint', '0'],
      ColorLoopUpdateFlags: ['uint', '0'],
      char_string: ['str', '""'],
      long_char_string: ['str', '""'],
      octet_string: ['bytes', 'b""'],
      long_octet_string: ['bytes', 'b""'],
      single: ['float32', '0.0'],
      double: ['float', '0.0'],
      boolean: ['bool', 'False'],
      int48: ['int', '0'],
      int16u: ['uint', '0'],
      int8s: ['int', '0'],
      int64s: ['int', '0'],
      int8u: ['uint', '0'],
      node_id: ['uint', '0']
    }
    for (const [type, [pythonType, pythonDefault]] of Object.entries(
      expected
    )) {
      expect(await pyType(type)).toEqual(pythonType)
      expect(await pyDefault(type)).toEqual(pythonDefault)
    }
    expect(await pyType('HueDirection', { ns: 'Color Control' })).toEqual(
      'Color Control.Enums.HueDirection'
    )
    expect(await pyDefault('HueDirection', { ns: 'Color Control' })).toEqual(
      '0'
    )
    expect(await pyType('TargetStruct', { ns: 'Binding' })).toEqual(
      'Binding.Structs.TargetStruct'
    )
    expect(await pyDefault('TargetStruct', { ns: 'Binding' })).toEqual(
      'field(default_factory=lambda: Binding.Structs.TargetStruct())'
    )
    expect(
      await pyType('TargetStruct', { cluster: '', ns: 'Binding' })
    ).toEqual('Binding.Structs.TargetStruct')

    const list = { isArray: true }
    expect(await pyType('int8u', {}, list)).toEqual('typing.List[uint]')
    expect(await pyType('int8u', {}, { entryType: 'int8u' })).toEqual(
      'typing.List[uint]'
    )
    expect(await pyType('int8u', { forceNotList: true }, list)).toEqual('uint')
    expect(await pyDefault('int8u', {}, list)).toEqual(
      'field(default_factory=lambda: [])'
    )
    expect(await pyDefault('int8u', { forceNotList: true }, list)).toEqual('0')
    const nullable = { isNullable: true }
    const optional = { isOptional: true }
    const both = { isNullable: true, isOptional: true }
    expect(await pyType('int8u', {}, nullable)).toEqual(
      'typing.Union[Nullable, uint]'
    )
    expect(await pyType('int8u', {}, optional)).toEqual('typing.Optional[uint]')
    expect(await pyType('int8u', {}, both)).toEqual(
      'typing.Union[None, Nullable, uint]'
    )
    expect(await pyType('int8u', { forceNotNullable: true }, nullable)).toEqual(
      'uint'
    )
    expect(await pyType('int8u', { forceNotOptional: true }, optional)).toEqual(
      'uint'
    )
    expect(await pyDefault('int8u', {}, nullable)).toEqual('NullValue')
    expect(await pyDefault('int8u', {}, optional)).toEqual('None')
    expect(await pyDefault('int8u', {}, both)).toEqual('None')

    // Cluster aware lookups
    const colorControl = await clusterId('Color Control')
    for (const clusterContext of [
      { clusterId: colorControl },
      { clusterRef: colorControl }
    ]) {
      expect(await pyType('node_id', {}, clusterContext)).toEqual('uint')
      expect(await pyDefault('node_id', {}, clusterContext)).toEqual('0')
    }

    // Without the Matter overrides, node_id resolves to a pointer type that
    // has no python equivalent, and the helpers have nothing to say about it.
    const plainContext = makeContext()
    plainContext.global.overridable = overridable
    expect(
      await appHelper.zapTypeToPythonClusterObjectType.call(
        plainContext,
        'node_id',
        { hash: {} }
      )
    ).toBeUndefined()
    expect(
      await appHelper.getPythonFieldDefault.call(plainContext, 'node_id', {
        hash: {}
      })
    ).toBeUndefined()

    // Types that no cluster claims live in the global namespace.
    jest
      .spyOn(queryZcl, 'selectEnumByNameAndClusterName')
      .mockResolvedValue({ enumClusterCount: 0 })
    expect(await pyType('HueDirection', { ns: 'Color Control' })).toEqual(
      'Globals.Enums.HueDirection'
    )
  },
  testUtil.timeout.medium()
)

test(
  'Typed literals and expressions',
  async () => {
    const literal = (value, type) =>
      appHelper.asTypedLiteral.call(typeContext(), value, type)
    expect(await literal(5, 'int32s')).toEqual('5L')
    expect(await literal(5, 'int64s')).toEqual('5LL')
    expect(await literal(5, 'int8u')).toEqual('5U')
    expect(await literal(5, 'int16u')).toEqual('5U')
    expect(await literal(5, 'int32u')).toEqual('5UL')
    expect(await literal(5, 'int64u')).toEqual('5ULL')
    expect(await literal(5, 'single')).toEqual('5.0f')
    expect(await literal(-5, 'single')).toEqual('-5.0f')
    expect(await literal(2.5, 'single')).toEqual('2.5f')
    expect(await literal(Infinity, 'single')).toEqual('INFINITY')
    expect(await literal(-Infinity, 'single')).toEqual('-INFINITY')
    expect(await literal(Infinity, 'double')).toEqual('INFINITY')
    expect(await literal(-Infinity, 'double')).toEqual('-INFINITY')
    expect(await literal(2.5, 'double')).toEqual(2.5)
    expect(await literal('text', 'int8u')).toEqual('text')

    const expression = (value, type, extra) =>
      appHelper.asTypedExpression.call(typeContext(extra), value, type)
    expect(await expression(undefined, 'int8u')).toBeUndefined()
    expect(await expression(7, 'int8u')).toEqual('7U')
    expect(await expression('7', 'int16u')).toEqual('7U')
    expect(await expression('name', 'int8u')).toEqual('name')
    // Variables are cast to the target type, nullable ones are unwrapped.
    const variables = {
      variables: {
        tests: [
          { name: 'plain', isNullable: false },
          { name: 'maybe', isNullable: true }
        ]
      }
    }
    expect(await expression('plain + maybe + 1', 'int8u', variables)).toEqual(
      'static_cast<uint8_t>(plain + maybe.Value() + 1)'
    )
    expect(await expression('a + b', 'int32s', variables)).toEqual(
      'static_cast<int32_t>(a + b)'
    )

    // Items iterated inside a cluster pass the cluster on to the type lookup.
    const colorControl = await clusterId('Color Control')
    for (const clusterContext of [
      { clusterId: colorControl },
      { clusterRef: colorControl }
    ]) {
      expect(
        await appHelper.asTypedLiteral.call(
          typeContext(clusterContext),
          7,
          'int16u'
        )
      ).toEqual('7U')
    }

    // Types that cannot be resolved are reported, not swallowed.
    jest.spyOn(console, 'log').mockImplementation(() => {})
    await expect(literal(5, 'no_such_type')).rejects.toBeDefined()
  },
  testUtil.timeout.medium()
)

test(
  'Event field, timed invoke and fabric scoped helpers',
  async () => {
    const fields = await appHelper.zcl_events_fields_by_event_name.call(
      makeContext(),
      'AccessControlEntryChanged',
      {
        hash: {},
        fn: (c) => `${c.label}:${c.name};`,
        inverse: () => ''
      }
    )
    expect(fields).toContain('AdminNodeID:AdminNodeID;')
    expect(fields).toContain('ChangeType:ChangeType;')

    const timed = await appHelper.zcl_commands_that_need_timed_invoke.call(
      makeContext({
        id: await clusterId('Administrator Commissioning')
      }),
      blockOptions()
    )
    expect(timed).toContain('OpenCommissioningWindow;')
    expect(timed).not.toContain('RevokeCommissioning;x')
    const notTimed = await appHelper.zcl_commands_that_need_timed_invoke.call(
      makeContext({ id: await clusterId('Identify') }),
      blockOptions()
    )
    expect(notTimed).toEqual('EMPTY')

    const fabricScoped = (type, hash) =>
      appHelper.if_is_fabric_scoped_struct.call(makeContext(), type, {
        ...ifOptions(hash)
      })
    expect(await fabricScoped('AccessControlEntryStruct', {})).toEqual('FN')
    expect(
      await fabricScoped('AccessControlEntryStruct', {
        cluster: 'Access Control'
      })
    ).toEqual('FN')
    expect(await fabricScoped('DeviceTypeStruct', {})).toEqual('INVERSE')
    expect(
      await fabricScoped('DeviceTypeStruct', { cluster: 'Descriptor' })
    ).toEqual('INVERSE')
    expect(await fabricScoped('NoSuchStruct', {})).toEqual('INVERSE')
  },
  testUtil.timeout.medium()
)

test(
  'Chip cluster, command and attribute iterators',
  async () => {
    const clusters = clustersHelper.ensureClusters(makeContext())
    const serverClusters = await clusters.getServerClusters()
    const clientClusters = await clusters.getClientClusters()
    const serverContext = (name) =>
      makeContext({ ...serverClusters.find((c) => c.name == name) })
    const clientContext = (name) =>
      makeContext({ ...clientClusters.find((c) => c.name == name) })
    const blocks = (hash = {}) => blockOptions(hash)

    expect(
      await chipHelper.chip_server_clusters.call(makeContext(), blocks())
    ).toContain('Identify;')
    expect(
      await chipHelper.chip_client_clusters.call(makeContext(), blocks())
    ).toContain('On/Off;')
    expect(
      await chipHelper.chip_clusters.call(
        makeContext(),
        blocks({ includeAll: false })
      )
    ).toContain('Identify;')
    expect(await chipHelper.chip_has_server_clusters.call(makeContext())).toBe(
      true
    )
    expect(await chipHelper.chip_has_client_clusters.call(makeContext())).toBe(
      true
    )
    expect(await chipHelper.chip_has_clusters.call(makeContext())).toBe(true)

    // Commands and responses, from either side.
    expect(
      await chipHelper.chip_cluster_commands.call(
        serverContext('Identify'),
        blocks()
      )
    ).toContain('TriggerEffect;')
    expect(
      await chipHelper.chip_cluster_commands.call(
        clientContext('On/Off'),
        blocks()
      )
    ).toContain('Toggle;')
    expect(
      await chipHelper.chip_cluster_responses.call(
        serverContext('Groups'),
        blocks()
      )
    ).toContain('AddGroupResponse;')
    expect(
      await chipHelper.chip_cluster_responses.call(
        clientContext('On/Off'),
        blocks()
      )
    ).toEqual('EMPTY')
    // Cluster details can also arrive as clusterName / clusterSide.
    expect(
      await chipHelper.chip_cluster_commands.call(
        makeContext({ clusterName: 'Identify', clusterSide: 'server' }),
        blocks()
      )
    ).toContain('Identify;')

    const identifyCommands = await clusters.getServerCommands('Identify')
    const triggerEffect = identifyCommands.find(
      (c) => c.name == 'TriggerEffect'
    )
    const commandContext = makeContext({
      ...triggerEffect,
      parent: serverContext('Identify')
    })
    expect(
      await chipHelper.chip_cluster_command_arguments.call(
        commandContext,
        blocks()
      )
    ).toEqual('EffectIdentifier;EffectVariant;')
    expect(
      await chipHelper.chip_cluster_command_arguments_with_structs_expanded.call(
        commandContext,
        blocks()
      )
    ).toEqual('EffectIdentifier;EffectVariant;')
    const addScene = (await clusters.getServerCommands('Scenes')).find(
      (c) => c.name == 'AddScene'
    )
    const addSceneContext = makeContext({
      ...addScene,
      parent: serverContext('Scenes')
    })
    expect(
      await chipHelper.chip_cluster_command_arguments_with_structs_expanded.call(
        addSceneContext,
        blocks()
      )
    ).toContain('AttributeValueList;')
    expect(
      await chipHelper.chip_cluster_command_arguments.call(
        addSceneContext,
        blocks()
      )
    ).toContain('ExtensionFieldSets;')
    // A command that the cluster does not have.
    const unknownCommand = makeContext({
      ...triggerEffect,
      id: -1,
      parent: serverContext('Identify')
    })
    expect(
      await chipHelper.chip_cluster_command_arguments_with_structs_expanded.call(
        unknownCommand,
        blocks()
      )
    ).toEqual('EMPTY')
    await expect(
      chipHelper.chip_cluster_command_arguments.call(unknownCommand, blocks())
    ).rejects.toThrow(TypeError)

    const groupResponses = await clusters.getServerResponses('Groups')
    const viewGroupResponse = groupResponses.find(
      (r) => r.name == 'ViewGroupResponse'
    )
    expect(
      await chipHelper.chip_cluster_response_arguments.call(
        makeContext({ ...viewGroupResponse, parent: serverContext('Groups') }),
        blocks()
      )
    ).toEqual('Status;GroupID;GroupName;')

    // Attributes and events
    expect(
      await chipHelper.chip_server_has_list_attributes.call(
        serverContext('Access Control'),
        blocks()
      )
    ).toBeTruthy()
    expect(
      await chipHelper.chip_server_has_list_attributes.call(
        serverContext('Identify'),
        blocks()
      )
    ).toBeUndefined()
    expect(
      await chipHelper.chip_server_has_reportable_attributes.call(
        serverContext('Identify'),
        blocks()
      )
    ).toBeTruthy()
    expect(
      await chipHelper.chip_server_cluster_attributes.call(
        serverContext('Identify'),
        blocks()
      )
    ).toContain('IdentifyTime;')
    expect(
      await chipHelper.chip_server_cluster_events.call(
        serverContext('Access Control'),
        blocks()
      )
    ).toContain('AccessControlEntryChanged;')
    expect(
      await chipHelper.chip_available_cluster_commands.call(
        serverContext('Identify'),
        blocks()
      )
    ).toContain('TriggerEffect;')
    expect(
      await chipHelper.chip_cluster_specific_structs.call(
        serverContext('Scenes'),
        blocks()
      )
    ).toContain('ExtensionFieldSet;')
    expect(
      await chipHelper.chip_shared_structs.call(makeContext(), {
        hash: {},
        fn: (c) => `${c.label};`,
        inverse: () => 'EMPTY'
      })
    ).toContain('TargetStruct;')
    expect(
      await chipHelper.chip_endpoints.call(makeContext(), {
        hash: {},
        fn: (c) => `${c.endpointId};`,
        inverse: () => 'EMPTY'
      })
    ).toContain('0;')
    expect(
      await chipHelper.chip_endpoint_clusters.call(
        makeContext({ clusters: [{ name: 'One' }, { name: 'Two' }] }),
        blocks()
      )
    ).toEqual('One;Two;')
    expect(
      await chipHelper.chip_attribute_list_entryTypes.call(
        makeContext({ code: 1, items: [{ name: 'a' }, { name: 'b' }] }),
        blocks()
      )
    ).toEqual('a;b;')

    // Global responses
    const globalResponses = await chipHelper.chip_server_global_responses.call(
      makeContext(),
      {
        hash: {},
        fn: (c) => `${c.chipCallback.name};`,
        inverse: () => 'EMPTY'
      }
    )
    expect(globalResponses).toContain('Int8u;')
    expect(globalResponses).toContain('CharString;')
    expect(globalResponses).not.toContain('List;')
    const basicGlobal = (argument) =>
      chipHelper.if_basic_global_response.call(
        makeContext({ response: { arguments: [argument] } }),
        ifOptions()
      )
    expect(await basicGlobal({ chipType: 'uint8_t' })).toEqual('FN')
    expect(
      await basicGlobal({ chipType: 'uint8_t', isNullable: true })
    ).toEqual('INVERSE')
    expect(
      await basicGlobal({ chipType: 'uint8_t', isOptional: true })
    ).toEqual('INVERSE')
    expect(await basicGlobal({ chipType: 'uint8_t', isStruct: true })).toEqual(
      'INVERSE'
    )
    expect(await basicGlobal({ chipType: 'uint8_t', isArray: true })).toEqual(
      'INVERSE'
    )
    expect(await basicGlobal({ chipType: 'not_a_chip_type' })).toEqual(
      'INVERSE'
    )
  },
  testUtil.timeout.medium()
)

test('Chip iterators refuse to run outside of their blocks', () => {
  jest.spyOn(console, 'log').mockImplementation(() => {})
  const outside = makeContext()
  // The helpers report the problem through an exception.
  expect(() =>
    chipHelper.chip_cluster_commands.call(outside, blockOptions())
  ).toThrow()
  expect(() =>
    chipHelper.chip_cluster_responses.call(outside, blockOptions())
  ).toThrow()
  expect(() =>
    chipHelper.chip_server_cluster_attributes.call(outside, blockOptions())
  ).toThrow()
  expect(() =>
    chipHelper.chip_server_cluster_events.call(outside, blockOptions())
  ).toThrow()
  expect(() =>
    chipHelper.chip_server_has_list_attributes.call(outside, blockOptions())
  ).toThrow()
  expect(() =>
    chipHelper.chip_cluster_command_arguments.call(outside, blockOptions())
  ).toThrow()
  expect(() =>
    chipHelper.chip_attribute_list_entryTypes.call(outside, blockOptions())
  ).toThrow()
  expect(() =>
    chipHelper.chip_available_cluster_commands.call(outside, blockOptions())
  ).toThrow()
  return expect(
    chipHelper.chip_cluster_specific_structs.call(outside, blockOptions())
  ).rejects.toBeDefined()
})

test(
  'Chip type conditionals',
  async () => {
    const context = makeContext()
    const bitmaps = await queryZcl.selectAllBitmaps(db, pkgIds[0])
    const strongBitmap = bitmaps.find((b) => b.name == 'ColorLoopUpdateFlags')

    const isEnum = (type) =>
      chipHelper.if_chip_enum.call(context, type, ifOptions())
    expect(await isEnum('vendor_id')).toEqual('FN')
    expect(await isEnum('HueDirection')).toEqual('FN')
    expect(await isEnum('int8u')).toEqual('INVERSE')

    const isComplex = (extra) =>
      chipHelper.if_chip_complex.call(makeContext(extra), ifOptions())
    expect(await isComplex({ isArray: true, type: 'int8u' })).toEqual('FN')
    expect(await isComplex({ type: 'array' })).toEqual('FN')
    expect(await isComplex({ type: 'TargetStruct' })).toEqual('FN')
    expect(await isComplex({ type: 'int8u' })).toEqual('INVERSE')

    const strongEnumType = (type) =>
      chipHelper.if_is_strongly_typed_chip_enum.call(context, type, ifOptions())
    expect(await strongEnumType('VENDOR_ID')).toEqual('FN')
    expect(await strongEnumType('HueDirection')).toEqual('FN')
    expect(await strongEnumType('enum8')).toEqual('INVERSE')
    expect(await strongEnumType('not_an_enum')).toEqual('INVERSE')

    const strongBitmapType = (type) =>
      chipHelper.if_is_strongly_typed_bitmap.call(context, type, ifOptions())
    expect(await strongBitmapType('ColorLoopUpdateFlags')).toEqual('FN')
    expect(await strongBitmapType(strongBitmap.id)).toEqual('FN')
    expect(await strongBitmapType('bitmap8')).toEqual('INVERSE')
    expect(await strongBitmapType('not_a_bitmap')).toEqual('INVERSE')
  },
  testUtil.timeout.medium()
)

test(
  'Chip access elements',
  async () => {
    const access = (entity, extra = {}) =>
      chipHelper.chip_access_elements.call(makeContext({ id: 1, ...extra }), {
        hash: { entity },
        fn: (c) => `${c.operation}=${c.role};`,
        inverse: () => 'EMPTY'
      })
    jest.spyOn(queryAccess, 'selectAttributeAccess').mockResolvedValue([
      { operation: null, role: null, accessModifier: 'fabric-scoped' },
      { operation: 'read', role: 'view', accessModifier: null },
      { operation: 'WRITE', role: 'Manage', accessModifier: null },
      { operation: 'invoke', role: 'administer', accessModifier: null }
    ])
    jest.spyOn(queryAccess, 'selectCommandAccess').mockResolvedValue([
      { operation: 'invoke', role: 'operate', accessModifier: null },
      { operation: 'invoke', role: 'administer', accessModifier: null }
    ])
    jest
      .spyOn(queryAccess, 'selectEventAccess')
      .mockResolvedValue([
        { operation: 'read', role: 'administer', accessModifier: null }
      ])
    // Defaults and operations that do not apply to the entity are left out.
    expect(await access('attribute')).toEqual('write=manage;')
    expect(await access('command')).toEqual('invoke=administer;')
    expect(await access('event')).toEqual('read=administer;')

    await expect(access(null)).rejects.toThrow(
      'Access helper requires entityType'
    )
    await expect(access('cluster')).rejects.toThrow(
      'Entity type cluster not supported. Requires: attribute/command/event.'
    )
  },
  testUtil.timeout.medium()
)

test(
  'Cluster data getters by name and side',
  async () => {
    const clusters = clustersHelper.ensureClusters(makeContext())
    const names = (items) => items.map((i) => i.name)
    const accessControl = 'Access Control'

    expect(names(await clusters.getServerClusters())).toContain(accessControl)
    expect(names(await clusters.getClientClusters())).toContain('On/Off')
    expect((await clusters.getCommands()).length).toBeGreaterThan(0)
    expect((await clusters.getResponses()).length).toBeGreaterThan(0)
    expect((await clusters.getAttributes()).length).toBeGreaterThan(0)
    expect(names(await clusters.getEvents())).toContain(
      'AccessControlEntryChanged'
    )

    expect(
      names(await clusters.getCommandsByClusterName('identify'))
    ).toContain('TriggerEffect')
    expect(names(await clusters.getResponsesByClusterName('Groups'))).toContain(
      'AddGroupResponse'
    )
    expect(
      names(await clusters.getAttributesByClusterName('Identify'))
    ).toContain('IdentifyTime')
    expect(
      names(await clusters.getEventsByClusterName(accessControl))
    ).toContain('AccessControlExtensionChanged')

    for (const side of ['server', 'client']) {
      expect(
        (await clusters.getCommandsByClusterSide(side)).length
      ).toBeGreaterThan(0)
      expect(
        (await clusters.getAttributesByClusterSide(side)).length
      ).toBeGreaterThanOrEqual(0)
      expect(
        Array.isArray(await clusters.getResponsesByClusterSide(side))
      ).toBe(true)
      expect(Array.isArray(await clusters.getEventsByClusterSide(side))).toBe(
        true
      )
    }
    expect(names(await clusters.getEventsByClusterSide('server'))).toContain(
      'AccessControlEntryChanged'
    )

    expect(names(await clusters.getClientCommands('On/Off'))).toContain(
      'Toggle'
    )
    expect(await clusters.getClientResponses('On/Off')).toEqual([])
    expect(await clusters.getClientAttributes('On/Off')).toEqual([])
    expect(await clusters.getClientEvents('On/Off')).toEqual([])
    expect(names(await clusters.getServerCommands('Identify'))).toContain(
      'Identify'
    )
    expect(names(await clusters.getServerResponses('Groups'))).toContain(
      'ViewGroupResponse'
    )
    expect(names(await clusters.getServerAttributes('Identify'))).toContain(
      'IdentifyTime'
    )
    expect(names(await clusters.getServerEvents(accessControl))).toContain(
      'AccessControlEntryChanged'
    )

    const used = await clusters.getUsedStructureNames()
    expect(used.has('AccessControlEntryStruct')).toBe(true)
    expect(
      (await clusters.getStructuresByClusterName(accessControl)).map(
        (s) => s.label
      )
    ).toContain('AccessControlEntryStruct')
    expect(await clusters.getStructuresByClusterName('Identify')).toEqual([])
    expect((await clusters.getSharedStructs()).map((s) => s.label)).toContain(
      'TargetStruct'
    )
    expect((await clusters.getEndPoints()).length).toBeGreaterThan(0)
  },
  testUtil.timeout.medium()
)

test(
  'Cluster data loaded for every cluster construct, not just enabled ones',
  async () => {
    jest.spyOn(console, 'log').mockImplementation(() => {})
    expect(() => clustersHelper.ensureClusters(undefined)).toThrow(
      "Don't have a context"
    )

    // Asking for all constructs, but only the enabled clusters.
    await resetClusters()
    const enabled = await chipHelper.chip_server_clusters.call(
      typeContext(),
      blockOptions({ includeAll: true })
    )
    expect(enabled).toContain('Identify;')
    const allConstructs = clustersHelper.ensureClusters(typeContext())
    const allCommands = await allConstructs.getCommands()
    expect(allCommands.some((c) => c.name == 'OpenCommissioningWindow')).toBe(
      true
    )
    expect(
      (await allConstructs.getAttributesByClusterName('Identify')).map(
        (a) => a.name
      )
    ).toContain('ClusterRevision')
    expect((await allConstructs.getEvents()).length).toBeGreaterThan(0)

    // Every cluster, on both sides.
    await resetClusters()
    const colorControl = await clusterId('Color Control')
    const everything = clustersHelper.ensureClusters(
      typeContext({ clusterRef: colorControl }),
      true,
      true
    )
    const allClusters = await queryZcl.selectAllClusters(db, pkgIds[0])
    expect((await everything.getServerClusters()).length).toEqual(
      allClusters.length
    )
    expect((await everything.getClientClusters()).length).toEqual(
      allClusters.length
    )
    expect(
      (await everything.getClusters()).every((c) => c.enabled === true)
    ).toBe(true)
    const commands = await everything.getCommandsByClusterName('Identify')
    expect(commands.map((c) => c.clusterSide)).toEqual(
      expect.arrayContaining(['client', 'server'])
    )
    expect(
      (await everything.getClientResponses('Groups')).map((r) => r.name)
    ).toContain('AddGroupResponse')

    // A context that names its cluster by id.
    await resetClusters()
    const byId = clustersHelper.ensureClusters(
      typeContext({ clusterId: colorControl })
    )
    expect((await byId.getAttributes()).length).toBeGreaterThan(0)
    await byId.ensurePostProcessingDone()
  },
  testUtil.timeout.long()
)
