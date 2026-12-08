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

const fs = require('fs')
const os = require('os')
const path = require('path')
const genEngine = require('../src-electron/generator/generation-engine')
const env = require('../src-electron/util/env')
const dbApi = require('../src-electron/db/db-api')
const querySession = require('../src-electron/db/query-session')
const overridable = require('../src-electron/generator/overridable')
const zclLoader = require('../src-electron/zcl/zcl-loader')
const importJs = require('../src-electron/importexport/import')
const testUtil = require('./test-util')

const matterDir = path.join(__dirname, '../src-electron/generator/matter')
const testGeneration = require(
  path.join(matterDir, 'app/zap-templates/common/ClusterTestGeneration.js')
)
const simulatedClusters = require(
  path.join(
    matterDir,
    'app/zap-templates/common/simulated-clusters/SimulatedClusters.js'
  )
)
const chipToolHelper = require(
  path.join(matterDir, 'chip-tool/templates/helper.js')
)
const chipToolTestHelper = require(
  path.join(matterDir, 'chip-tool/templates/tests/helper.js')
)

const templateDir = path.join(__dirname, 'gen-template/matter-test-gen-helpers')
const templateJson = path.join(templateDir, 't.json')

let db
let sessionId
let zclPackageId
let tmpYamlDir
const generated = {}

beforeAll(async () => {
  env.setDevelopmentEnv()
  db = await dbApi.initDatabaseAndLoadSchema(
    env.sqliteTestFile('gen-matter-test-gen-helpers'),
    env.schemaFile(),
    env.zapVersion()
  )
  let ctx = await zclLoader.loadZcl(db, env.builtinMatterZclMetafile())
  zclPackageId = ctx.packageId
  sessionId = await querySession.createBlankSession(db)
  await importJs.importDataFromFile(db, testUtil.matterTestFile.allClusters, {
    sessionId: sessionId
  })
  tmpYamlDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zap-test-gen-'))
  fs.copyFileSync(
    path.join(templateDir, 'yaml/TestHelperSuiteB.yaml'),
    path.join(tmpYamlDir, 'TestHelperSuiteB.yaml')
  )
}, testUtil.timeout.medium())

afterAll(async () => {
  fs.rmSync(tmpYamlDir, { recursive: true, force: true })
  await dbApi.closeDatabase(db)
}, testUtil.timeout.short())

afterEach(() => {
  jest.restoreAllMocks()
})

/**
 * Builds a handlebars-like context to call the helpers directly. Test suites
 * written by the tests below are looked up in a temporary directory.
 *
 * @param {*} extra
 * @returns context
 */
function directContext(extra = {}) {
  return {
    global: {
      db: db,
      sessionId: sessionId,
      zclPackageIds: [zclPackageId],
      promises: [],
      overridable: overridable,
      templatePath: path.join(templateDir, 'suite.zapt'),
      resource: (key) =>
        ({
          'pics-metafile': path.join(templateDir, 'yaml/pics.yaml'),
          'certification-metadir': path.join(templateDir, 'yaml/certification'),
          'test-metadir': tmpYamlDir
        })[key]
    },
    ...extra
  }
}

/**
 * Handlebars options that return an empty string for every block and record
 * the contexts the blocks were rendered with.
 *
 * @param {*} hash
 * @returns options with a `blocks` array
 */
function blockOptions(hash = {}) {
  let blocks = []
  return {
    hash: hash,
    blocks: blocks,
    fn: (context) => {
      blocks.push(context)
      return ''
    },
    inverse: (context) => {
      blocks.push({ inverse: true, ...context })
      return ''
    }
  }
}

const defaultConfig = `
config:
  nodeId: 1
  endpoint: 0
  cluster: 'Unit Testing'
`

/**
 * Writes a YAML test suite in the temporary directory and parses it through
 * the chip_tests helper.
 *
 * @param {*} name
 * @param {*} yaml
 * @param {*} hash
 * @returns the parsed suite
 */
async function loadSuite(name, yaml, hash = { includeAllClusters: true }) {
  fs.writeFileSync(path.join(tmpYamlDir, name + '.yaml'), yaml)
  let options = blockOptions(hash)
  await testGeneration.chip_tests.call(directContext(), [name], options)
  return options.blocks[0]
}

/**
 * Renders the blocks of an iterating helper in the context of a given item.
 *
 * @param {*} helper
 * @param {*} item
 * @returns the blocks
 */
async function iterate(helper, item) {
  let options = blockOptions()
  await helper.call(
    { global: item.global || directContext().global, ...item },
    options
  )
  return options.blocks
}

function silenceConsole() {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  jest.spyOn(console, 'log').mockImplementation(() => {})
}

/**
 * Makes process.exit throw, so that printErrorAndExit can be observed.
 */
function interceptExit() {
  silenceConsole()
  jest.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Error(`process.exit(${code})`)
  })
}

/**
 * Parsing the suite is expected to fail, and report the given message.
 *
 * @param {*} name
 * @param {*} body
 * @param {*} message
 * @param {*} config
 */
async function expectParseError(name, body, message, config = defaultConfig) {
  silenceConsole()
  await expect(
    loadSuite(name, `name: ${name}\n${config}${body}`)
  ).rejects.toThrow()
  expect(console.error).toHaveBeenCalledWith(expect.stringContaining(message))
}

/**
 * Parsing the suite is expected to print the error and exit.
 *
 * @param {*} name
 * @param {*} body
 * @param {*} message
 */
async function expectExit(name, body, message) {
  interceptExit()
  await expect(
    loadSuite(name, `name: ${name}\n${defaultConfig}${body}`)
  ).rejects.toThrow('process.exit(1)')
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining(message))
}

test(
  'Generate the test templates from the YAML fixtures',
  async () => {
    let ctx = await genEngine.loadTemplates(db, templateJson)
    expect(ctx.templateData.name).toEqual(
      'Matter test generation helpers templates'
    )
    let genResult = await genEngine.generate(
      db,
      sessionId,
      ctx.packageId,
      {},
      { disableDeprecationWarnings: true }
    )
    expect(genResult.hasErrors).toEqual(false)
    Object.assign(generated, genResult.content)
    expect(Object.keys(generated).sort()).toEqual([
      'simulated-clusters.out',
      'suite-names.out',
      'suite.out',
      'type-helpers.out'
    ])
  },
  testUtil.timeout.long()
)

describe('Suite from a JSON list of tests', () => {
  test('Suite header, pics, config and variables', () => {
    const out = generated['suite.out']
    expect(out).toContain(
      'SUITE Test helper coverage suite file=TestHelperSuite total=34'
    )
    expect(out).toContain('PICS TEST.S: Server side of the test cluster.')
    expect(out).toContain('PICS TEST.C: Client side of the test cluster.')
    // Known variables get their type from the helper, the others from the yaml.
    expect(out).toContain(
      'CONFIG nodeId type=NODE_ID chipType=chip::NodeId default=305414945 nullable=false has=true getType=NODE_ID getDefault=305414945'
    )
    expect(out).toContain(
      'CONFIG timeout type=INT16U chipType=uint16_t default=90'
    )
    expect(out).toContain(
      'CONFIG byteValue type=int8u chipType=uint8_t default=7'
    )
    expect(out).toContain(
      'CONFIG text type=char_string chipType=chip::CharSpan default=hello'
    )
    expect(out).toContain('CONFIG missing has=false numeric has=false')
    // Variables come from the saveAs of command and attribute responses.
    expect(out).toContain(
      'VARIABLE sameResult type=BOOLEAN chipType= nullable= has=true getType=BOOLEAN'
    )
    expect(out).toContain(
      'VARIABLE sum type=INT8U chipType=uint8_t nullable=false has=true getType=INT8U getNullable=false'
    )
    expect(out).toContain('VARIABLE savedList type=INT8U')
  })

  test('Simulated cluster steps', () => {
    const out = generated['suite.out']
    expect(out).toContain(
      'ITEM 0 "Wait for a delay" name=WaitForMs cluster=DelayCommands'
    )
    expect(out).toContain(
      'ENCODABLE chip::app::Clusters::DelayCommands::Commands::WaitForMs::Type'
    )
    expect(out).toContain('PARAM ms type=INT32U')
    expect(out).toContain('VALUE 100')
    // Control characters, quotes and non ASCII characters are octal escaped.
    expect(out).toContain('VALUE café "quoted"')
    expect(out).toContain('ESCAPED caf\\351 \\042quoted\\042')
    expect(out).toContain('pics=TEST.S && !TEST.C')
    // Optional arguments which are not given are left out.
    expect(out).toContain('identity=beta')
    expect(out).toContain('PARAM kvs type=CHAR_STRING chipType= optional=true')
    expect(out).not.toContain('PARAM registerKey')
    expect(out).toContain(
      'RPARAM Equals expected=true:false constraints= saveAs=sameResult property=value.equals'
    )
  })

  test('Commands', () => {
    const out = generated['suite.out']
    expect(out).toContain(
      'ENCODABLE chip::app::Clusters::UnitTesting::Commands::Test::Type'
    )
    expect(out).toContain(
      'ITEM 5 "Command sent to a group" name=SendGroupCommand cluster=Unit Testing endpoint=1 identity=alpha wait=false group=true groupId=12'
    )
    expect(out).toContain('endpoint=0 identity=alpha')
    expect(out).toContain('RESPONSE error=0 clusterError= command=Test')
    expect(out).toContain(
      'RPARAM returnValue expected=true:3 constraints=true saveAs=sum property=value.returnValue'
    )
    expect(out).toContain('CONSTRAINT minValue=1')
    expect(out).toContain('CONSTRAINT maxValue=5')
    expect(out).toContain(
      'RESPONSE error=EMBER_ZCL_STATUS_FAILURE clusterError=5 command=TestSpecific'
    )
    expect(out).toContain('RESPONSE error=1 clusterError= command=TestSpecific')
    expect(out).toContain('PARAM arg1 type=SimpleStruct chipType=_SimpleStruct')
    for (const member of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
      expect(out).toContain(`STRUCTITEM ${member} present`)
    }
    expect(out).toContain('VALUE 1,2,3')
    expect(out).toContain('LISTITEM 3')
    expect(out).toContain('RPARAM arg1 expected=true:3,2,1')
  })

  test('Nullable, optional and absent struct members', () => {
    const out = generated['suite.out']
    expect(out).toContain('PARAM NullableInt type=INT16U')
    expect(out).toContain('NULL VALUE')
    expect(out).toContain(
      'PARAM OptionalInt type=INT16U chipType=uint16_t optional=true'
    )
    expect(out).toContain('RPARAM NullableIntWasNull')
    expect(out).toContain('property=value.nullableIntValue.Value()')
    expect(out).toContain('unwrapped=value.nullableIntValue')
    // Optional members of a struct that are not in the yaml can be left out,
    // the others have to be there.
    expect(out).toContain('LISTSTRUCTITEM NullableInt present')
    expect(out).toContain('LISTSTRUCTITEM OptionalInt absent')
    expect(out).toContain('LISTSTRUCTITEM NullableOptionalList absent')
  })

  test('Attributes', () => {
    const out = generated['suite.out']
    expect(out).toContain('name=WriteAttribute cluster=Unit Testing')
    expect(out).toContain(
      'name=WriteGroupAttribute cluster=Unit Testing endpoint=1 identity=alpha wait=false group=true groupId=7'
    )
    expect(out).toContain('PARAM int8u type=int8u chipType=uint8_t')
    expect(out).toContain('ENCODABLE chip::app::DataModel::Nullable<uint8_t>')
    expect(out).toContain('fabricFiltered=false')
    expect(out).toContain('fabricFiltered=true')
    // A null expected value is only a placeholder that has to be checked.
    expect(out).toContain(
      'RPARAM nullable_int8u expected=true:YOU SHOULD HAVE CHECKED (isLiteralNull definedValue) constraints=true'
    )
    expect(out).toContain('CONSTRAINT notValue=5')
    expect(out).toContain('OCTET \\x0a\\x0B LENGTH 2')
    expect(out).toContain('RPARAM octet_string expected=true:hex:abcd')
    expect(out).toContain('ENCODABLE chip::ByteSpan')
    expect(out).toContain(
      'DECODABLE chip::app::DataModel::DecodableList<uint8_t>'
    )
    expect(out).toContain(
      'RPARAM list_int8u expected=true:1,2 constraints= saveAs=savedList'
    )
    expect(out).toContain(
      'RPARAM range_restricted_int8u expected=: constraints=true'
    )
    expect(out).toContain('CONSTRAINT type=int8u')
    expect(out).toContain(
      'ENCODABLE chip::app::Clusters::UnitTesting::Structs::SimpleStruct::Type'
    )
    expect(out).toContain(
      'DECODABLE chip::app::Clusters::UnitTesting::Structs::SimpleStruct::DecodableType'
    )
  })

  test('Subscriptions get a synthesized report step', () => {
    const out = generated['suite.out']
    expect(out).toContain(
      'ITEM 21 "Report: Subscribe to an attribute and expect a report" name=WaitForReport'
    )
    expect(out).toContain(
      'RESPONSE error=0 clusterError= command=waitForReport optional=false async=true name=WaitForReport'
    )
    expect(out).toContain(
      'ITEM 22 "Subscribe to an attribute and expect a report" name=SubscribeAttribute'
    )
    expect(out).toContain('subscribe=true hasReport=true')
    expect(out).toContain('PARAM minInterval type=int16u chipType=uint16_t')
    expect(out).toContain('PARAM maxInterval type=int16u chipType=uint16_t')
    // The step without a response has no report.
    expect(out).toContain(
      'ITEM 23 "Subscribe to an attribute without a report" name=SubscribeAttribute'
    )
    expect(out).toContain(
      'ITEM 24 "Wait for a report of an attribute" name=WaitForReport'
    )
  })

  test('Events', () => {
    const out = generated['suite.out']
    expect(out).toContain(
      'name=ReadEvent cluster=Unit Testing endpoint=1 identity=alpha wait=false group= groupId= pics= fabricFiltered= subscribe= hasReport= multiple=true'
    )
    expect(out).toContain(
      'DECODABLE chip::app::Clusters::UnitTesting::Events::TestEvent::DecodableType'
    )
    expect(out).toContain('name=SubscribeEvent')
    expect(out).toContain(
      'PARAM minInterval type=int16u chipType=uint16_t optional=\n    VALUE 3'
    )
    expect(out).toContain(
      'name=WaitForReport cluster=Unit Testing endpoint=1 identity=alpha wait=false group= groupId= pics= fabricFiltered= subscribe= hasReport= multiple=true'
    )
  })

  test('Wait steps and disabled steps', () => {
    const out = generated['suite.out']
    for (const name of ['WaitAttribute', 'WaitEvent', 'WaitCommand']) {
      expect(out).toContain(`name=${name} cluster=Unit Testing`)
    }
    expect(out).toMatch(
      /ITEM \d+ "Wait for an attribute subscription" name=WaitAttribute .* wait=true .* subscribe=true/
    )
    expect(out).toMatch(
      /ITEM \d+ "Wait for an event subscription" name=WaitEvent .* wait=true .* subscribe=true/
    )
    expect(out).toContain(
      'ENCODABLE chip::app::Clusters::UnitTesting::Commands::TestSpecific::Type'
    )
    expect(out).not.toContain('Disabled step')
  })
})

describe('Suites from a list of names', () => {
  test('The suite and the certification suite are both loaded', () => {
    const out = generated['suite-names.out']
    expect(out).toContain(
      'SUITE Second suite without a cluster default file=TestHelperSuiteB total=2'
    )
    expect(out).toContain('CONFIG nodeId default=1 type=NODE_ID')
    expect(out).toContain('CONFIG timeout default=10 type=INT16U')
    expect(out).toContain(
      'ITEM 0 "Start with no optional arguments" name=Reboot cluster=SystemCommands\n  NO PARAMETERS'
    )
    expect(out).toContain('PARAM nullable_int8u')
    expect(out).toContain(
      'SUITE 1.1. Certification style suite file=Test_TC_HELPER_1 total=2'
    )
    expect(out).toContain('CONFIG cluster default=On/Off type=CHAR_STRING')
    // The timeout is always there, so that the command line can set it.
    expect(out).toContain(
      'CONFIG timeout default=kTimeoutInSeconds type=INT16U'
    )
    expect(out).toContain(
      'ITEM 1 "Read the OnOff attribute" name=ReadAttribute cluster=On/Off'
    )
    expect(out).toContain('RPARAM OnOff expected=true:true')
  })
})

describe('Simulated clusters', () => {
  test('Clusters, commands and responses are iterated', () => {
    const out = generated['simulated-clusters.out']
    for (const cluster of [
      'CommissionerCommands',
      'DelayCommands',
      'DiscoveryCommands',
      'EqualityCommands',
      'LogCommands',
      'SystemCommands'
    ]) {
      expect(out).toContain(`CLUSTER ${cluster}\n`)
    }
    expect(out).not.toContain('CLUSTER On/Off')
    expect(out).toContain(
      'COMMAND WaitForCommissionee\n    ARGUMENT nodeId NODE_ID optional=\n    ARGUMENT expireExistingSession BOOLEAN optional=true'
    )
    expect(out).toContain('COMMAND UserPrompt')
    expect(out).toContain(
      'RESPONSE GetCommissionerNodeIdResponse\n    FIELD nodeId NODE_ID'
    )
    // The equality commands share one response, which is listed once.
    expect(out.match(/RESPONSE EqualityResponse/g)).toHaveLength(1)
    expect(out).toContain('FIELD Equals BOOLEAN')
  })
})

describe('Chip tool helpers rendered in a template', () => {
  test('Types of the test suites', () => {
    const out = generated['type-helpers.out']
    expect(out).toContain(
      'TEST TYPE int8u=int8u list=list enum=enum8 bitmap=bitmap8'
    )
    expect(out).toContain('DELIMITED on-off-toggle')
    expect(out).toContain('UTF8 6')
  })

  test('Minimum and maximum values', () => {
    const out = generated['type-helpers.out']
    expect(out).toContain(
      'MIN int8s=INT8_MIN int16u=0 bool=0 single=-std::numeric_limits<float>::infinity()'
    )
    expect(out).toContain(
      'MAX int8s=INT8_MAX int16u=UINT16_MAX bool=1 double=std::numeric_limits<double>::infinity() string=err'
    )
    expect(out).toContain(
      'MORE MIN INT16_MIN INT32_MIN INT64_MIN 0 0 0 -std::numeric_limits<double>::infinity()'
    )
    expect(out).toContain(
      'MORE MAX INT16_MAX INT32_MAX INT64_MAX UINT8_MAX UINT32_MAX UINT64_MAX std::numeric_limits<float>::infinity()'
    )
  })

  test('Structs are named after their cluster, or detail when shared', () => {
    const out = generated['type-helpers.out']
    expect(out).toContain('STRUCT Unit Testing SimpleStruct\n')
    expect(out).toContain('STRUCT Access Control AccessControlEntryStruct\n')
    expect(out).toContain('STRUCT detail LabelStruct\n')
  })
})

describe('Pure helpers', () => {
  test('Literal null and hex strings', () => {
    expect(testGeneration.isLiteralNull(null)).toBe(true)
    expect(testGeneration.isLiteralNull(undefined)).toBe(false)
    expect(testGeneration.isLiteralNull('')).toBe(false)
    expect(testGeneration.isHexString('hex:0a')).toBe(true)
    expect(testGeneration.isHexString('0a')).toBe(false)
    expect(testGeneration.isHexString('')).toBeFalsy()
    expect(testGeneration.isHexString(null)).toBeFalsy()
  })

  test('Octet strings', () => {
    expect(testGeneration.octetStringFromHexString('hex:0a0B')).toEqual(
      '\\x0a\\x0B'
    )
    expect(testGeneration.octetStringLengthFromHexString('hex:0a0b0c')).toEqual(
      3
    )
    expect(testGeneration.octetStringLengthFromHexString('hex:')).toEqual(0)
    expect(() => testGeneration.octetStringFromHexString('hex:0a0')).toThrow(
      'hexadecimal string'
    )
    expect(() => testGeneration.octetStringFromHexString('hex:0g')).toThrow(
      'invalid hexadecimal character'
    )
    expect(
      testGeneration.octetStringEscapedForCLiteral('a"b\n\u00e9c')
    ).toEqual('a\\042b\\012\\351c')
  })

  test('Test only clusters', () => {
    expect(testGeneration.isTestOnlyCluster('LogCommands')).toBe(true)
    expect(testGeneration.isTestOnlyCluster('On/Off')).toBe(false)
    expect(simulatedClusters.isTestOnlyCluster('SystemCommands')).toBe(true)
  })

  test('Struct item values', () => {
    const value = { a: 1 }
    const options = blockOptions()
    expect(
      testGeneration.if_include_struct_item_value.call({}, value, 'a', {
        fn: () => 'present',
        inverse: () => 'absent'
      })
    ).toEqual('present')
    expect(
      testGeneration.if_include_struct_item_value.call(
        { isOptional: true },
        value,
        'b',
        { fn: () => 'present', inverse: () => 'absent' }
      )
    ).toEqual('absent')
    expect(() =>
      testGeneration.if_include_struct_item_value.call({}, value, 'b', options)
    ).toThrow('Value not provided for b')
  })

  test('Arrays are checked', () => {
    expect(testGeneration.ensureIsArray([1], {})).toBeUndefined()
    interceptExit()
    expect(() => testGeneration.ensureIsArray.call({}, 'text', {})).toThrow(
      'process.exit(1)'
    )
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('Expected array but instead got string')
    )
  })

  test('Expected lists and constraints', async () => {
    let options = blockOptions()
    await testGeneration.chip_tests_iterate_expected_list.call(
      { global: 'g', parent: 'p', name: 'n', type: 't' },
      [1, 2],
      options
    )
    expect(options.blocks.map((b) => b.value)).toEqual([1, 2])
    expect(options.blocks[0]).toMatchObject({
      name: 'n',
      type: 't',
      isArray: false,
      isNullable: false
    })

    options = blockOptions({ context: { global: 'x', name: 'other' } })
    await testGeneration.chip_tests_iterate_expected_list.call({}, [3], options)
    expect(options.blocks[0]).toMatchObject({
      global: 'x',
      name: 'other',
      value: 3
    })

    options = blockOptions()
    await testGeneration.chip_tests_iterate_constraints.call(
      { global: 'g' },
      { global: 'skipped', minValue: 1, maxValue: 2 },
      options
    )
    expect(options.blocks.map((b) => [b.constraint, b.value])).toEqual([
      ['minValue', 1],
      ['maxValue', 2]
    ])
  })

  test('Property values of responses', () => {
    const parent = { isCommand: true }
    expect(
      chipToolTestHelper.asPropertyValue.call(
        { parent: parent, name: 'ReturnValue', isOptional: true },
        { hash: {} }
      )
    ).toEqual('value.returnValue.Value()')
    expect(
      chipToolTestHelper.asPropertyValue.call(
        { parent: parent, name: 'ReturnValue', isOptional: true },
        { hash: { dontUnwrapValue: true } }
      )
    ).toEqual('value.returnValue')
    expect(
      chipToolTestHelper.asPropertyValue.call(
        { parent: {}, name: 'attribute' },
        { hash: {} }
      )
    ).toEqual('value')
    expect(
      chipToolTestHelper.asPropertyValue.call(
        {},
        {
          hash: { context: { parent: parent, name: 'X', isOptional: false } }
        }
      )
    ).toEqual('value.x')
  })

  test('Utf8 length and delimited commands', () => {
    expect(chipToolTestHelper.utf8StringLength('abc')).toEqual(3)
    expect(chipToolTestHelper.utf8StringLength('h\u00e9llo')).toEqual(6)
    expect(chipToolHelper.asDelimitedCommand('OnOffToggle')).toEqual(
      'on-off-toggle'
    )
  })

  test('Unsupported encodable and decodable types', async () => {
    await expect(chipToolTestHelper.asEncodableType.call({})).rejects.toThrow(
      'Unsupported encodable type'
    )
    await expect(
      chipToolTestHelper.asEncodableType.call({
        eventObject: {},
        event: 'TestEvent'
      })
    ).rejects.toThrow('Unsupported encodable type')
    await expect(chipToolTestHelper.asDecodableType.call({})).rejects.toThrow(
      'Unsupported decodable type'
    )
  })

  test('Test types of the same type', async () => {
    expect(await chipToolHelper.assertSameTestType('int8u', 'int8u')).toEqual(
      ''
    )
    const context = {
      parent: {
        cluster: 'Unit Testing',
        parent: { parent: { filename: 'File', testName: 'Name' } }
      },
      name: 'boolean'
    }
    await expect(
      chipToolHelper.assertSameTestType.call(context, 'int8u', 'int16u')
    ).rejects.toMatch(
      'Cluster Unit Testing Attribute: boolean: Constraint type "int16u" does not match the current type "int8u".'
    )
  })

  test('Underlying types for the minimum and maximum values', async () => {
    let context = directContext({ clusterId: 6 })
    expect(await chipToolHelper.asTypeMinValue.call(context, 'int8s')).toEqual(
      'INT8_MIN'
    )
    context = directContext({ clusterRef: 6 })
    expect(await chipToolHelper.asTypeMaxValue.call(context, 'int8u')).toEqual(
      'UINT8_MAX'
    )
    silenceConsole()
    await expect(
      chipToolHelper.asTypeMinValue.call(directContext(), 'char_string')
    ).rejects.toMatch('asTypeMinValue: Unhandled underlying type')
    expect(
      await chipToolHelper.asTypeMaxValue.call(directContext(), 'char_string')
    ).toEqual('err')
  })
})

describe('Simulated cluster lookups', () => {
  test('Commands, attributes and events of a cluster', async () => {
    const context = directContext()
    const clusters = await simulatedClusters.getClusters(context, true)
    const names = clusters.map((cluster) => cluster.name)
    expect(names).toContain('Unit Testing')
    expect(names).toContain('DelayCommands')
    expect(
      (await simulatedClusters.getCommands(context, 'DelayCommands')).map(
        (command) => command.name
      )
    ).toEqual([
      'WaitForMs',
      'WaitForCommissioning',
      'WaitForCommissionee',
      'WaitForMessage'
    ])
    const waitForMs = (
      await simulatedClusters.getCommands(context, 'DelayCommands')
    )[0]
    expect(waitForMs.hasSpecificArguments).toBe(true)
    expect(waitForMs.hasSpecificResponse).toBeUndefined()
    const commissioning = (
      await simulatedClusters.getCommands(context, 'DelayCommands')
    )[1]
    expect(commissioning.arguments).toEqual([])
    expect(commissioning.response).toEqual({ arguments: [] })
    // Simulated clusters declare neither attributes nor events.
    expect(
      await simulatedClusters.getAttributes(context, 'LogCommands')
    ).toBeUndefined()
    expect(
      await simulatedClusters.getEvents(context, 'LogCommands')
    ).toBeUndefined()
    expect(
      (await simulatedClusters.getEvents(context, 'Unit Testing')).map(
        (event) => event.name
      )
    ).toContain('TestEvent')
    expect(
      (await simulatedClusters.getAttributes(context, 'Unit Testing')).map(
        (attribute) => attribute.name
      )
    ).toContain('nullable_int8u')
    expect(
      (await simulatedClusters.getCommands(context, 'On/Off')).map(
        (command) => command.name
      )
    ).toContain('Toggle')
  })
})

describe('Variable lookups', () => {
  const suite = {
    variables: {
      config: [{ name: 'byteValue', type: 'int8u', defaultValue: 7 }],
      tests: [{ name: 'sum', type: 'INT8U', isNullable: true }]
    }
  }

  test('Variables are found in the parents of the context', () => {
    const child = { parent: { parent: suite } }
    expect(testGeneration.chip_tests_variables_has.call(child, 'sum')).toBe(
      true
    )
    expect(testGeneration.chip_tests_variables_has.call(child, 'nope')).toBe(
      false
    )
    expect(
      testGeneration.chip_tests_variables_has.call(child, new String('sum'))
    ).toBe(true)
    expect(testGeneration.chip_tests_variables_has.call(child, 3)).toBe(false)
    expect(
      testGeneration.chip_tests_variables_get_type.call(child, 'sum')
    ).toEqual('INT8U')
    expect(
      testGeneration.chip_tests_variables_is_nullable.call(child, 'sum')
    ).toBe(true)
    expect(testGeneration.chip_tests_config_has.call(child, 'byteValue')).toBe(
      true
    )
    expect(
      testGeneration.chip_tests_config_get_type.call(child, 'byteValue')
    ).toEqual('int8u')
    expect(
      testGeneration.chip_tests_config_get_default_value.call(
        child,
        'byteValue'
      )
    ).toEqual(7)
  })

  test('Unknown variables', () => {
    expect(testGeneration.chip_tests_config_has.call({}, 'byteValue')).toBe(
      false
    )
    expect(() =>
      testGeneration.chip_tests_variables_get_type.call(suite, 'nope')
    ).toThrow('Variable nope can not be found')
    expect(() =>
      testGeneration.chip_tests_variables_is_nullable.call({}, 'nope')
    ).toThrow('Variable nope can not be found')
    expect(() =>
      testGeneration.chip_tests_config_get_type.call(suite, 'nope')
    ).toThrow('Variable nope can not be found')
    expect(() =>
      testGeneration.chip_tests_config_get_default_value.call(suite, 'nope')
    ).toThrow('Variable nope can not be found')
  })
})

describe('Parsing suites', () => {
  test('Tests given as an array, without the all clusters option', async () => {
    const options = blockOptions()
    await testGeneration.chip_tests.call(
      directContext(),
      ['TestHelperSuiteB'],
      options
    )
    expect(options.blocks).toHaveLength(1)
    expect(options.blocks[0].filename).toEqual('TestHelperSuiteB')
  })

  test('Tests given as a comma separated list', async () => {
    const options = blockOptions({ includeAllClusters: true })
    await testGeneration.chip_tests.call(
      directContext(),
      'TestHelperSuiteB, Test_TC_HELPER_1',
      options
    )
    expect(options.blocks.map((b) => b.filename)).toEqual([
      'TestHelperSuiteB',
      'Test_TC_HELPER_1'
    ])
    expect(options.blocks[1].tests[0]).toMatchObject({
      cluster: 'On/Off',
      commandName: 'SendCommand',
      isCommand: true,
      hasSpecificArguments: true
    })
  })

  test('Defaults of a test step', async () => {
    const suite = await loadSuite(
      'TestDefaults',
      `name: Defaults
config:
  nodeId: 1
  endpoint: 3
  cluster: 'Unit Testing'
tests:
  - label: 'Read'
    command: 'readAttribute'
    attribute: 'boolean'
  - label: 'Read an event'
    command: 'readEvent'
    event: 'TestEvent'
    response:
      - values:
          - name: 'TestEvent'
            value: { arg1: 1 }
      - values:
          - name: 'TestEvent'
            value: { arg1: 2 }
    optional: true
    async: true
`
    )
    expect(suite.totalTests).toEqual(2)
    expect(suite.tests[0]).toMatchObject({
      identity: 'alpha',
      endpoint: 3,
      PICS: '',
      disabled: false,
      index: 0,
      fabricFiltered: true,
      isReadAttribute: true,
      commandName: 'ReadAttribute'
    })
    expect(suite.tests[0].response[0]).toMatchObject({
      error: 0,
      optional: false,
      async: false
    })
    expect(suite.tests[1].expectMultipleResponses).toBe(true)
    expect(suite.tests[1].response).toHaveLength(2)
    expect(suite.tests[1].response[1].values[0].value).toEqual({ arg1: 2 })
    expect(suite.tests[1].response[0]).toMatchObject({
      optional: true,
      async: true
    })
    expect(suite.variables.config.map((v) => v.name)).toEqual([
      'nodeId',
      'endpoint',
      'cluster',
      'timeout'
    ])
  })

  test('A sample of the failures while reading a suite', async () => {
    await expectParseError(
      'ErrNoCluster',
      `
tests:
  - label: 'No cluster'
    command: 'Test'
`,
      'Test does not have any "cluster" defined.',
      'config:\n  endpoint: 0\n'
    )
    await expectParseError(
      'ErrNoEndpoint',
      `
tests:
  - label: 'No endpoint'
    command: 'Test'
`,
      'Test does not have any "endpoint" defined.',
      "config:\n  cluster: 'Unit Testing'\n"
    )
    await expectParseError(
      'ErrPics',
      `
tests:
  - label: 'Unknown PICS'
    command: 'Test'
    PICS: 'TEST.S && NOPE.S'
`,
      'PICS database does not contains any defined value for: NOPE.S'
    )
    await expectParseError(
      'ErrWriteWithoutValue',
      `
tests:
  - label: 'Write without a value'
    command: 'writeAttribute'
    attribute: 'int8u'
`,
      'Test does not have a "value" defined.'
    )
    await expectParseError(
      'ErrWriteWithResponseValue',
      `
tests:
  - label: 'Write that expects a value'
    command: 'writeAttribute'
    attribute: 'int8u'
    arguments:
      value: 1
    response:
      value: 1
`,
      'Test has a "value" or a "constraints" defined.'
    )
    await expectParseError(
      'ErrUnknownResponseKey',
      `
tests:
  - label: 'Unknown key'
    command: 'TestSpecific'
    response:
      values:
        - name: 'returnValue'
          other: 3
`,
      'Unknown key "other"'
    )
    await expectParseError(
      'ErrUnnamedCommandValue',
      `
tests:
  - label: 'Unnamed value'
    command: 'TestSpecific'
    response:
      value: 3
`,
      'Test value does not have a named argument.'
    )
  })

  test('Report steps need an attribute or an event', async () => {
    silenceConsole()
    await expect(
      loadSuite(
        'ErrReportWithoutTarget',
        `name: ErrReportWithoutTarget
${defaultConfig}
tests:
  - label: 'No attribute and no event'
    command: 'waitForReport'
`
      )
    ).rejects.toThrow()
  })

  test('Group ids can only be used with writes and commands', async () => {
    await expectExit(
      'ErrGroupRead',
      `
tests:
  - label: 'Read from a group'
    command: 'readAttribute'
    attribute: 'boolean'
    groupId: 5
`,
      "can't be sent to group 5"
    )
  })

  test('Unknown clusters, commands, attributes and events', async () => {
    await expectExit(
      'ErrCluster',
      `
tests:
  - label: 'Unknown cluster'
    cluster: 'Nothing'
    command: 'Test'
`,
      'Missing cluster "Nothing" in:'
    )
    await expectExit(
      'ErrCommand',
      `
tests:
  - label: 'Unknown command'
    command: 'Nothing'
`,
      'Missing Command "Nothing" in:'
    )
    await expectExit(
      'ErrAttribute',
      `
tests:
  - label: 'Unknown attribute'
    command: 'readAttribute'
    attribute: 'Nothing'
`,
      'Missing Attribute "Nothing" in:'
    )
    await expectExit(
      'ErrEvent',
      `
tests:
  - label: 'Unknown event'
    command: 'readEvent'
    event: 'Nothing'
`,
      'Missing Event "Nothing" in:'
    )
  })

  test('Failures while reading the variables', async () => {
    silenceConsole()
    await expect(
      loadSuite(
        'ErrNoDefault',
        `name: ErrNoDefault
config:
  nodeId: 1
  endpoint: 0
  cluster: 'Unit Testing'
  noDefault:
    type: int8u
tests:
  - label: 'Command'
    command: 'Test'
`
      )
    ).rejects.toThrow("No default value defined for config 'noDefault'")
    await expect(
      loadSuite(
        'ErrUnsafeDefault',
        `name: ErrUnsafeDefault
config:
  nodeId: 1
  endpoint: 0
  cluster: 'Unit Testing'
  big:
    type: int64u
    defaultValue: 12345678901234567890
tests:
  - label: 'Command'
    command: 'Test'
`
      )
    ).rejects.toThrow("Default value defined for config 'big' is too large")

    await expectParseError(
      'ErrDuplicateVariable',
      `
tests:
  - label: 'First'
    command: 'TestAddArguments'
    arguments:
      values:
        - name: 'arg1'
          value: 1
        - name: 'arg2'
          value: 1
    response:
      values:
        - name: 'returnValue'
          saveAs: 'same'
  - label: 'Second'
    command: 'TestAddArguments'
    arguments:
      values:
        - name: 'arg1'
          value: 1
        - name: 'arg2'
          value: 1
    response:
      values:
        - name: 'returnValue'
          saveAs: 'same'
`,
      'Variable with name: same is already registered.'
    )
    await expectParseError(
      'ErrEventVariable',
      `
tests:
  - label: 'Event'
    command: 'readEvent'
    event: 'TestEvent'
    response:
      saveAs: 'savedEvent'
`,
      'is not supported. Only commands and attributes are supported.'
    )
  })
})

describe('Rendering the parameters and responses of parsed steps', () => {
  test('Missing arguments', async () => {
    const suite = await loadSuite(
      'ErrMissingArgument',
      `name: ErrMissingArgument
${defaultConfig}
tests:
  - label: 'Missing one argument'
    command: 'TestAddArguments'
    arguments:
      values:
        - name: 'arg1'
          value: 1
  - label: 'Unused response value'
    command: 'TestSpecific'
    response:
      values:
        - name: 'returnValue'
          value: 1
        - name: 'other'
          value: 2
  - label: 'Value too large for a double'
    command: 'TestAddArguments'
    arguments:
      values:
        - name: 'arg1'
          value: 12345678901234567890
        - name: 'arg2'
          value: 1
  - label: 'No value'
    command: 'TestAddArguments'
    arguments:
      values:
        - name: 'arg1'
        - name: 'arg2'
          value: 1
  - label: 'Argument names are not case sensitive'
    command: 'TestAddArguments'
    arguments:
      values:
        - name: 'ARG2'
          value: 2
        - name: 'Arg1'
          value: 1
    response:
      values:
        - name: 'RETURNVALUE'
          value: 3
`
    )
    interceptExit()
    await expect(
      iterate(testGeneration.chip_tests_item_parameters, suite.tests[0])
    ).rejects.toThrow('process.exit(1)')
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('Missing "arg2" in arguments list')
    )

    await expect(
      iterate(
        testGeneration.chip_tests_item_response_parameters,
        suite.tests[1].response[0]
      )
    ).rejects.toThrow('process.exit(1)')
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('Missing "other" in response arguments list')
    )

    await expect(
      iterate(testGeneration.chip_tests_item_parameters, suite.tests[2])
    ).rejects.toThrow('process.exit(1)')
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('arg1 value 12345678901234567000 is too large')
    )

    await expect(
      iterate(testGeneration.chip_tests_item_parameters, suite.tests[3])
    ).rejects.toThrow('Unsupported value: undefined')

    const parameters = await iterate(
      testGeneration.chip_tests_item_parameters,
      suite.tests[4]
    )
    expect(parameters.map((p) => [p.name, Number(p.definedValue)])).toEqual([
      ['arg1', 1],
      ['arg2', 2]
    ])
    const responses = await iterate(
      testGeneration.chip_tests_item_response_parameters,
      suite.tests[4].response[0]
    )
    expect(responses.map((r) => [r.name, r.hasExpectedValue])).toEqual([
      ['returnValue', true]
    ])
  })

  test('Items that are not a command, attribute or event', async () => {
    interceptExit()
    await expect(
      iterate(testGeneration.chip_tests_item_parameters, {
        cluster: 'Unit Testing',
        arguments: { values: [] }
      })
    ).rejects.toThrow('process.exit(1)')
    expect(console.log).toHaveBeenCalledWith(
      expect.stringContaining('Unsupported command type')
    )
  })

  test('Wait steps have no parameters', async () => {
    const suite = await loadSuite(
      'WaitSteps',
      `name: WaitSteps
${defaultConfig}
tests:
  - label: 'Wait'
    wait: 'TestSpecific'
`
    )
    const blocks = await iterate(
      testGeneration.chip_tests_item_parameters,
      suite.tests[0]
    )
    // Only the empty (inverse) block is rendered.
    expect(blocks).toHaveLength(1)
    expect(blocks[0].inverse).toBe(true)
  })

  test('Subscriptions expose their intervals as parameters', async () => {
    const suite = await loadSuite(
      'Subscriptions',
      `name: Subscriptions
${defaultConfig}
tests:
  - label: 'Subscribe'
    command: 'subscribeAttribute'
    attribute: 'boolean'
    minInterval: 1
    maxInterval: 9
`
    )
    const parameters = await iterate(
      testGeneration.chip_tests_item_parameters,
      suite.tests[0]
    )
    expect(parameters.map((p) => p.name)).toEqual([
      'minInterval',
      'maxInterval'
    ])
    expect(parameters.map((p) => p.definedValue)).toEqual([1, 9])
  })
})

describe('Simulated cluster iterators outside of their blocks', () => {
  test('Parameters need a command', async () => {
    silenceConsole()
    await expect(
      testGeneration.chip_tests_only_cluster_command_parameters.call(
        { parent: { name: 'LogCommands' } },
        blockOptions()
      )
    ).rejects.toThrow(
      'Not inside a ({#chip_tests_only_cluster_commands}} block.'
    )
    await expect(
      testGeneration.chip_tests_only_cluster_response_parameters.call(
        { parent: { name: 'LogCommands' } },
        blockOptions()
      )
    ).rejects.toThrow(
      'Not inside a ({#chip_tests_only_cluster_responses}} block.'
    )
  })

  test('Commands of a cluster are listed', async () => {
    const context = directContext({ name: 'LogCommands' })
    const options = blockOptions()
    await testGeneration.chip_tests_only_cluster_commands.call(context, options)
    expect(options.blocks.map((b) => b.name)).toEqual(['Log', 'UserPrompt'])

    const params = blockOptions()
    await testGeneration.chip_tests_only_cluster_command_parameters.call(
      directContext({
        parent: { name: 'LogCommands' },
        arguments: [{ name: 'message' }],
        response: {}
      }),
      params
    )
    expect(params.blocks.map((b) => b.name)).toEqual(['message'])

    const responses = blockOptions()
    await testGeneration.chip_tests_only_cluster_responses.call(
      directContext({ name: 'EqualityCommands' }),
      responses
    )
    expect(responses.blocks).toHaveLength(1)
    expect(responses.blocks[0].responseName).toEqual('EqualityResponse')

    const responseParams = blockOptions()
    await testGeneration.chip_tests_only_cluster_response_parameters.call(
      directContext({
        parent: { name: 'EqualityCommands' },
        arguments: [{ name: 'Equals' }],
        responseName: 'EqualityResponse'
      }),
      responseParams
    )
    expect(responseParams.blocks.map((b) => b.name)).toEqual(['Equals'])
  })
})
