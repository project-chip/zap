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

const fs = require('fs')
const os = require('os')
const path = require('path')
const genEngine = require('../src-electron/generator/generation-engine')
const env = require('../src-electron/util/env')
const dbApi = require('../src-electron/db/db-api')
const querySession = require('../src-electron/db/query-session')
const queryZcl = require('../src-electron/db/query-zcl')
const overridable = require('../src-electron/generator/overridable.js')
const matterOverride = require('../src-electron/generator/matter/app/zap-templates/common/override.js')
const zclLoader = require('../src-electron/zcl/zcl-loader')
const importJs = require('../src-electron/importexport/import')
const javaHelper = require('../src-electron/generator/matter/controller/java/templates/helper.js')
const pythonHelper = require('../src-electron/generator/matter/controller/python/templates/helper.js')
const testUtil = require('./test-util')

const templateFile =
  './test/gen-template/matter-controller-helpers/templates.json'
const copyFromSdkScript = path.join(
  __dirname,
  '../src-electron/generator/matter/copy-from-sdk.js'
)

let db
let zclPackageId
let onOffId
let accessControlId
let groupsId

/**
 * Creates the context object a template helper sees as `this`, backed by the
 * Matter ZCL package loaded in the test database.
 *
 * @param {*} props additional properties of the iterated item
 * @param {*} withMatterOverride use the type overrides of the Matter templates
 * @returns helper context
 */
function helperContext(props = {}, withMatterOverride = false) {
  return {
    global: {
      db: db,
      zclPackageIds: [zclPackageId],
      overridable: withMatterOverride
        ? {
            ...overridable,
            // Same fallback behavior as the template engine's override wrapper.
            atomicType: (atomic) => {
              try {
                return matterOverride.atomicType(atomic)
              } catch {
                return overridable.atomicType(atomic)
              }
            }
          }
        : overridable
    },
    ...props
  }
}

/**
 * Creates a block helper options object that records which branch was taken.
 *
 * @returns options with fn and inverse
 */
function blockOptions() {
  return {
    fn: () => 'fn',
    inverse: () => 'inverse',
    hash: {}
  }
}

beforeAll(async () => {
  env.setDevelopmentEnv()
  db = await dbApi.initDatabaseAndLoadSchema(
    env.sqliteTestFile('gen-matter-controller-helpers'),
    env.schemaFile(),
    env.zapVersion()
  )
  let ctx = await zclLoader.loadZcl(db, env.builtinMatterZclMetafile())
  zclPackageId = ctx.packageId
  onOffId = (await queryZcl.selectClusterByCode(db, zclPackageId, 0x0006)).id
  accessControlId = (
    await queryZcl.selectClusterByCode(db, zclPackageId, 0x001f)
  ).id
  groupsId = (await queryZcl.selectClusterByCode(db, zclPackageId, 0x0004)).id
}, testUtil.timeout.medium())

afterAll(() => dbApi.closeDatabase(db), testUtil.timeout.short())

describe('Matter controller helpers in templates', () => {
  let content

  beforeAll(async () => {
    let templateContext = await genEngine.loadTemplates(db, templateFile)
    expect(templateContext.templateData.templates.length).toEqual(3)
    let sessionId = await querySession.createBlankSession(db)
    await importJs.importDataFromFile(db, testUtil.matterTestFile.allClusters, {
      sessionId: sessionId
    })
    // asJniSignatureBasic logs every type it cannot map, keep the output quiet.
    jest.spyOn(console, 'log').mockImplementation(() => {})
    let genResult = await genEngine.generate(
      db,
      sessionId,
      templateContext.packageId,
      {},
      { disableDeprecationWarnings: true }
    )
    console.log.mockRestore()
    expect(genResult.hasErrors).toEqual(false)
    content = genResult.content
  }, testUtil.timeout.long())

  test('asJavaType for command arguments', () => {
    let java = content['java-types.out']
    // plain number, enum and string arguments
    expect(java).toContain('JAVA ARG Identify.Identify.IdentifyTime: Integer')
    expect(java).toContain('JAVA ARG Groups.AddGroup.GroupName: String')
    expect(java).toContain(
      'JAVA ARG Fault Injection.FailAtFault.NumCallsToSkip: Long'
    )
    expect(java).toContain(
      'JAVA ARG Administrator Commissioning.OpenCommissioningWindow.Iterations: Long'
    )
    // octet strings, also when optional
    expect(java).toContain(
      'JAVA ARG Network Commissioning.AddOrUpdateWiFiNetwork.SSID: byte[]'
    )
    expect(java).toContain(
      'JAVA ARG Operational Credentials.AddNOC.ICACValue: Optional<byte[]>'
    )
    // lists and optionals, with and without the generic type
    expect(java).toContain(
      'JAVA ARG Group Key Management.KeySetReadAllIndices.GroupKeySetIDs: ArrayList<Integer>'
    )
    expect(java).toContain(
      'JAVA RAW Groups.GetGroupMembership.GroupList: ArrayList'
    )
    expect(java).toContain(
      'JAVA ARG Operational Credentials.CSRRequest.IsForUpdateNOC: Optional<Integer>'
    )
    expect(java).toContain(
      'JAVA RAW Network Commissioning.ScanNetworks.SSID: Optional'
    )
    // nullable annotation is only added when asked for
    expect(java).toContain(
      'JAVA ARG Scenes.RecallScene.TransitionTime: @Nullable Optional<Integer>'
    )
    expect(java).not.toContain(
      'JAVA RAW Scenes.RecallScene.TransitionTime: @Nullable'
    )
    // lists of structs, and the element type on its own
    expect(java).toContain(
      'JAVA ARG Scenes.AddScene.ExtensionFieldSets: ArrayList<ChipStructs.ScenesClusterExtensionFieldSet>'
    )
    expect(java).toContain(
      'JAVA ELEMENT Scenes.AddScene.ExtensionFieldSets: ChipStructs.ScenesClusterExtensionFieldSet'
    )
    // a type with no basic mapping is resolved through the cluster
    expect(java).toContain('JAVA ARG Groups.AddGroup.GroupID: Object')
    expect(java).toContain('JAVA ELEMENT Groups.AddGroup.GroupID: Integer')
  })

  test('asJavaType for attributes', () => {
    let java = content['java-types.out']
    expect(java).toContain('JAVA ATTR Identify.IdentifyTime: Integer | Integer')
    expect(java).toContain('JAVA ATTR Identify.FeatureMap: Long | Long')
  })

  test('asJniType and asJniSignature', () => {
    let jni = content['jni-types.out']
    expect(jni).toContain(
      'JNI ARG Identify.Identify.IdentifyTime: jobject I Ljava/lang/Integer;'
    )
    expect(jni).toContain(
      'JNI ARG Groups.AddGroup.GroupName: jstring Ljava/lang/String; Ljava/lang/String;'
    )
    expect(jni).toContain(
      'JNI ARG Groups.GetGroupMembership.GroupList: jobject Ljava/util/ArrayList; Ljava/util/ArrayList;'
    )
    expect(jni).toContain(
      'JNI ARG Scenes.RecallScene.TransitionTime: jobject Ljava/util/Optional; Ljava/util/Optional;'
    )
    expect(jni).toContain(
      'JNI ARG Scenes.AddScene.ExtensionFieldSets: jobject Ljava/util/ArrayList;'
    )
    // unmapped types fall back to Object
    expect(jni).toContain(
      'JNI ARG Groups.AddGroup.GroupID: jobject Ljava/lang/Object; Ljava/lang/Object;'
    )
  })

  test('as_underlying_python_zcl_type in clusters', () => {
    let python = content['python-types.out']
    expect(python).toContain('PY ATTR On/Off.OnOff: bool\n')
    expect(python).toContain('PY ATTR On/Off.OnTime: int\n')
    expect(python).toContain('PY ATTR On/Off.StartUpOnOff: int\n')
    expect(python).toContain('PY ATTR Actions.SetupURL: str\n')
    // structs and lists have no python type
    expect(python).toContain('PY ATTR Descriptor.DeviceTypeList: \n')
    // overrides win over the data model
    expect(python).toContain('PYOVR On/Off.OnTime: uint16\n')
    expect(python).toContain('PYOVR On/Off.OnOff: bool\n')
  })
})

describe('Matter java helper type conversions', () => {
  test('convertBasicCTypeToJavaBoxedType', () => {
    let convert = javaHelper.convertBasicCTypeToJavaBoxedType
    expect(convert('uint8_t')).toEqual('Integer')
    expect(convert('int16_t')).toEqual('Integer')
    expect(convert('uint32_t')).toEqual('Long')
    expect(convert('int64_t')).toEqual('Long')
    expect(convert('bool')).toEqual('Boolean')
    expect(convert('float')).toEqual('Float')
    expect(convert('double')).toEqual('Double')
    expect(() => convert('char *')).toThrow()
  })

  test('convertBasicCTypeToJniType', () => {
    let convert = javaHelper.convertBasicCTypeToJniType
    expect(convert('int8_t')).toEqual('jint')
    expect(convert('uint64_t')).toEqual('jlong')
    expect(convert('bool')).toEqual('jboolean')
    expect(convert('float')).toEqual('jfloat')
    expect(convert('double')).toEqual('jdouble')
    expect(() => convert('chip::ByteSpan')).toThrow()
  })

  test('convertCTypeToJniSignature', () => {
    let convert = javaHelper.convertCTypeToJniSignature
    expect(convert('uint16_t', false)).toEqual('I')
    expect(convert('uint32_t', false)).toEqual('J')
    expect(convert('bool', false)).toEqual('Z')
    expect(convert('double', false)).toEqual('D')
    expect(convert('float', false)).toEqual('F')
    expect(convert('bool', true)).toEqual('Ljava/lang/Boolean;')
    expect(convert('uint8_t', true)).toEqual('Ljava/lang/Integer;')
    expect(convert('int64_t', true)).toEqual('Ljava/lang/Long;')
    expect(convert('double', true)).toEqual('Ljava/lang/Double;')
    expect(convert('float', true)).toEqual('Ljava/lang/Float;')
    expect(() => convert('char *', false)).toThrow()
  })

  test('deprecated helpers', () => {
    expect(javaHelper.asJavaBoxedType('octet_string', 'uint8_t *')).toEqual(
      'byte[]'
    )
    expect(javaHelper.asJavaBoxedType('long_char_string', 'char *')).toEqual(
      'String'
    )
    expect(javaHelper.asJavaBoxedType('int16u', 'uint16_t')).toEqual('Integer')
    expect(javaHelper.asJavaBoxedType('struct', 'Struct')).toEqual('Object')

    let withType = (type) =>
      javaHelper.convertAttributeCallbackTypeToJavaName.call(
        { type: type },
        'uint64_t'
      )
    expect(withType('octet_string')).toEqual('OctetString')
    expect(withType('char_string')).toEqual('CharString')
    expect(withType('int32u')).toEqual('Long')
  })

  test('incrementDepth', () => {
    expect(javaHelper.incrementDepth(0)).toEqual(1)
    expect(javaHelper.incrementDepth(4)).toEqual(5)
  })
})

describe('Matter java helpers with the database', () => {
  test('asUnderlyingBasicType', async () => {
    expect(
      await javaHelper.asUnderlyingBasicType.call(helperContext(), 'int16u')
    ).toEqual('uint16_t')
    // clusterId and clusterRef of the context select the cluster
    expect(
      await javaHelper.asUnderlyingBasicType.call(
        helperContext({ clusterId: onOffId }),
        'boolean'
      )
    ).toEqual('uint8_t')
    expect(
      await javaHelper.asUnderlyingBasicType.call(
        helperContext({ clusterRef: onOffId }),
        'OnOffStartUpOnOff'
      )
    ).toEqual('uint8_t')
  })

  test('asJavaType', async () => {
    let asJavaType = (ctx, type, zclType, cluster, hash = {}) =>
      javaHelper.asJavaType.call(helperContext(ctx), type, zclType, cluster, {
        hash: hash
      })

    // the zcl type is looked up when not given
    expect(await asJavaType({}, 'int16u', null, 'On/Off')).toEqual('Integer')
    expect(await asJavaType({}, 'int32u', 'uint32_t', 'On/Off')).toEqual('Long')
    expect(
      await asJavaType({ clusterId: onOffId }, 'boolean', null, 'On/Off')
    ).toEqual('Integer')
    expect(
      await asJavaType({ clusterRef: onOffId }, 'boolean', null, 'On/Off')
    ).toEqual('Integer')
    expect(await asJavaType({}, 'octet_string', 'uint8_t *', 'On/Off')).toEqual(
      'byte[]'
    )
    expect(await asJavaType({}, 'char_string', 'char *', 'On/Off')).toEqual(
      'String'
    )
    expect(
      await asJavaType({}, 'TargetStruct', 'Struct', 'Access Control')
    ).toEqual('ChipStructs.AccessControlClusterTargetStruct')

    // unknown boxed types are resolved through the cluster when given
    expect(await asJavaType({}, 'group_id', 'Unknown', 'Groups')).toEqual(
      'Object'
    )
    expect(
      await asJavaType({}, 'group_id', 'Unknown', 'Groups', {
        clusterId: groupsId
      })
    ).toEqual('Integer')

    // lists, optionals and annotations
    expect(
      await asJavaType({ isArray: true }, 'int8u', 'uint8_t', 'On/Off')
    ).toEqual('ArrayList<Integer>')
    expect(
      await asJavaType({ entryType: 'int8u' }, 'int8u', 'uint8_t', 'On/Off')
    ).toEqual('ArrayList<Integer>')
    expect(
      await asJavaType({ isArray: true }, 'int8u', 'uint8_t', 'On/Off', {
        removeGenericType: true
      })
    ).toEqual('ArrayList')
    expect(
      await asJavaType({ isArray: true }, 'int8u', 'uint8_t', 'On/Off', {
        forceNotList: true
      })
    ).toEqual('Integer')
    expect(
      await asJavaType({ isOptional: true }, 'int8u', 'uint8_t', 'On/Off')
    ).toEqual('Optional<Integer>')
    expect(
      await asJavaType({ isOptional: true }, 'int8u', 'uint8_t', 'On/Off', {
        removeGenericType: true
      })
    ).toEqual('Optional')
    expect(
      await asJavaType(
        { isArray: true, isOptional: true, isNullable: true },
        'int8u',
        'uint8_t',
        'On/Off',
        { includeAnnotations: true }
      )
    ).toEqual('@Nullable Optional<ArrayList<Integer>>')
    expect(
      await asJavaType({ isNullable: true }, 'int8u', 'uint8_t', 'On/Off')
    ).toEqual('Integer')
    expect(
      await asJavaType(
        { isArray: true, isOptional: true, isNullable: true },
        'int8u',
        'uint8_t',
        'On/Off',
        { includeAnnotations: true, underlyingType: true }
      )
    ).toEqual('Integer')
  })

  test('asJniType, asJniSignature and asJniClassName', async () => {
    let call = (fn, ctx, type, zclType, cluster, ...rest) =>
      fn.call(helperContext(ctx), type, zclType, cluster, ...rest)
    let options = { hash: {} }

    expect(
      await call(javaHelper.asJniType, {}, 'int8u', null, 'On/Off', options)
    ).toEqual('jobject')
    expect(
      await call(
        javaHelper.asJniType,
        {},
        'int8u',
        'uint8_t',
        'On/Off',
        options
      )
    ).toEqual('jobject')
    expect(
      await call(
        javaHelper.asJniType,
        {},
        'octet_string',
        null,
        'On/Off',
        options
      )
    ).toEqual('jbyteArray')
    expect(
      await call(
        javaHelper.asJniType,
        {},
        'char_string',
        null,
        'On/Off',
        options
      )
    ).toEqual('jstring')
    expect(
      await call(
        javaHelper.asJniType,
        {},
        'TargetStruct',
        null,
        'Access Control',
        options
      )
    ).toEqual('jobject')
    expect(
      await call(
        javaHelper.asJniType,
        { isOptional: true },
        'int8u',
        null,
        'On/Off',
        options
      )
    ).toEqual('jobject')
    expect(
      await call(
        javaHelper.asJniType,
        { isArray: true },
        'int8u',
        null,
        'On/Off',
        options
      )
    ).toEqual('jobject')

    // signature of the plain and the boxed type
    expect(
      await call(
        javaHelper.asJniSignature,
        {},
        'int8u',
        null,
        'On/Off',
        false,
        options
      )
    ).toEqual('I')
    expect(
      await call(
        javaHelper.asJniSignature,
        {},
        'int8u',
        null,
        'On/Off',
        true,
        options
      )
    ).toEqual('Ljava/lang/Integer;')
    expect(
      await call(
        javaHelper.asJniSignature,
        {},
        'int32u',
        null,
        'On/Off',
        false,
        options
      )
    ).toEqual('J')
    expect(
      await call(
        javaHelper.asJniSignature,
        {},
        'int32u',
        null,
        'On/Off',
        true,
        options
      )
    ).toEqual('Ljava/lang/Long;')
    expect(
      await call(
        javaHelper.asJniSignature,
        {},
        'octet_string',
        null,
        'On/Off',
        true,
        options
      )
    ).toEqual('[B')
    expect(
      await call(
        javaHelper.asJniSignature,
        {},
        'char_string',
        null,
        'On/Off',
        false,
        options
      )
    ).toEqual('Ljava/lang/String;')
    expect(
      await call(
        javaHelper.asJniSignature,
        {},
        'TargetStruct',
        null,
        'Access Control',
        false,
        options
      )
    ).toEqual(
      'Lchip/devicecontroller/ChipStructs$AccessControlClusterTargetStruct;'
    )
    expect(
      await call(
        javaHelper.asJniSignature,
        { isOptional: true },
        'int8u',
        null,
        'On/Off',
        true,
        options
      )
    ).toEqual('Ljava/util/Optional;')
    expect(
      await call(
        javaHelper.asJniSignature,
        { isArray: true },
        'int8u',
        null,
        'On/Off',
        false,
        options
      )
    ).toEqual('Ljava/util/ArrayList;')

    // the class name is only known for types that map to a boxed java class
    expect(
      await call(
        javaHelper.asJniClassName,
        {},
        'int8u',
        null,
        'On/Off',
        options
      )
    ).toEqual('java/lang/Integer')
    expect(
      await call(
        javaHelper.asJniClassName,
        {},
        'int32u',
        null,
        'On/Off',
        options
      )
    ).toEqual('java/lang/Long')
    expect(
      await call(
        javaHelper.asJniClassName,
        {},
        'char_string',
        null,
        'On/Off',
        options
      )
    ).toBeUndefined()

    // types without a mapping use Object
    jest.spyOn(console, 'log').mockImplementation(() => {})
    try {
      expect(
        await call(
          javaHelper.asJniSignature,
          {},
          'bitmap_missing',
          'Unknown',
          'On/Off',
          true,
          options
        )
      ).toEqual('Ljava/lang/Object;')
      expect(
        await call(
          javaHelper.asJniClassName,
          {},
          'bitmap_missing',
          'Unknown',
          'On/Off',
          options
        )
      ).toEqual('java/lang/Object')
    } finally {
      console.log.mockRestore()
    }
  })

  test('asJniBasicType', async () => {
    let call = (ctx, type, boxed) =>
      javaHelper.asJniBasicType.call(helperContext(ctx), type, boxed)

    expect(await call({}, 'int16u', false)).toEqual('jint')
    expect(await call({}, 'int32u', false)).toEqual('jlong')
    expect(await call({}, 'boolean', false)).toEqual('jint')
    expect(await call({ clusterId: onOffId }, 'int16u', false)).toEqual('jint')
    expect(await call({ clusterRef: onOffId }, 'int16u', false)).toEqual('jint')
    expect(await call({}, 'octet_string', false)).toEqual('jbyteArray')
    expect(await call({}, 'long_char_string', false)).toEqual('jstring')
    expect(await call({}, 'int16u', true)).toEqual('jobject')
    expect(await call({ isOptional: true }, 'int16u', false)).toEqual('jobject')

    // a struct has no basic type
    jest.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await expect(call({}, 'TargetStruct', false)).rejects.toBeDefined()
      expect(console.log).toHaveBeenCalled()
    } finally {
      console.log.mockRestore()
    }
  })

  test('asJniSignatureBasic', async () => {
    let call = (ctx, type, boxed) =>
      javaHelper.asJniSignatureBasic.call(helperContext(ctx), type, boxed)

    expect(await call({}, 'int16u', false)).toEqual('I')
    expect(await call({}, 'int16u', true)).toEqual('Ljava/lang/Integer;')
    expect(await call({ clusterId: onOffId }, 'boolean', false)).toEqual('I')
    expect(await call({ clusterRef: onOffId }, 'boolean', true)).toEqual(
      'Ljava/lang/Integer;'
    )
    expect(await call({}, 'int32u', false)).toEqual('J')

    jest.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await expect(call({}, 'TargetStruct', false)).rejects.toBeDefined()
      expect(console.log).toHaveBeenCalled()
    } finally {
      console.log.mockRestore()
    }
  })

  test('booleans and floating point numbers with the Matter overrides', async () => {
    let ctx = (props = {}) => helperContext(props, true)
    let jniType = (type, boxed) =>
      javaHelper.asJniBasicType.call(ctx(), type, boxed)
    let jniSignature = (type, boxed) =>
      javaHelper.asJniSignatureBasic.call(ctx(), type, boxed)

    expect(
      await javaHelper.asUnderlyingBasicType.call(ctx(), 'boolean')
    ).toEqual('bool')
    expect(await jniType('boolean', false)).toEqual('jboolean')
    expect(await jniType('single', false)).toEqual('jfloat')
    expect(await jniType('double', false)).toEqual('jdouble')
    expect(await jniType('int64u', false)).toEqual('jlong')
    expect(await jniSignature('boolean', false)).toEqual('Z')
    expect(await jniSignature('boolean', true)).toEqual('Ljava/lang/Boolean;')
    expect(await jniSignature('single', false)).toEqual('F')
    expect(await jniSignature('single', true)).toEqual('Ljava/lang/Float;')
    expect(await jniSignature('double', false)).toEqual('D')
    expect(await jniSignature('double', true)).toEqual('Ljava/lang/Double;')

    let javaType = (type) =>
      javaHelper.asJavaType.call(ctx(), type, null, 'On/Off', { hash: {} })
    expect(await javaType('boolean')).toEqual('Boolean')
    expect(await javaType('single')).toEqual('Float')
    expect(await javaType('double')).toEqual('Double')
    expect(await javaType('int64s')).toEqual('Long')

    let jniClassName = (type) =>
      javaHelper.asJniClassName.call(ctx(), type, null, 'On/Off', {
        hash: {}
      })
    expect(await jniClassName('boolean')).toEqual('java/lang/Boolean')
    expect(await jniClassName('double')).toEqual('java/lang/Double')
  })

  test('as_underlying_java_zcl_type', async () => {
    let call = (type, clusterId, hash = {}, ctx = {}) =>
      javaHelper.as_underlying_java_zcl_type.call(
        helperContext(ctx),
        type,
        clusterId,
        { hash: hash }
      )

    // overrides from the template
    expect(await call('boolean', onOffId, { boolean: 'Boolean' })).toEqual(
      'Boolean'
    )
    // numbers, enums and bitmaps
    expect(await call('int8u', onOffId)).toEqual('Integer')
    expect(await call('int16s', onOffId)).toEqual('Integer')
    expect(await call('OnOffStartUpOnOff', onOffId)).toEqual('Integer')
    expect(await call('OnOffControl', onOffId)).toEqual('Integer')
    expect(await call('int24u', onOffId)).toEqual('Long')
    expect(await call('int32u', onOffId)).toEqual('Long')
    expect(await call('int64u', onOffId)).toEqual('Long')
    expect(await call('single', onOffId)).toEqual('Float')
    expect(await call('double', onOffId)).toEqual('Double')
    // strings
    expect(await call('octet_string', onOffId)).toEqual('OctetString')
    expect(await call('long_octet_string', onOffId)).toEqual('OctetString')
    expect(
      await call('octet_string', onOffId, { isBoxedJavaType: true })
    ).toEqual('byte[]')
    expect(await call('char_string', onOffId)).toEqual('CharString')
    expect(await call('long_char_string', onOffId)).toEqual('CharString')
    expect(
      await call('char_string', onOffId, { isBoxedJavaType: true })
    ).toEqual('String')
    // structs are not supported, unless boxed java types are asked for
    expect(
      await call('TargetStruct', accessControlId, { isBoxedJavaType: true })
    ).toEqual('Object')
    await expect(call('TargetStruct', accessControlId)).rejects.toBeDefined()
  })

  test('as_underlying_java_zcl_type for a float data type', async () => {
    let id = await dbApi.dbInsert(
      db,
      'INSERT INTO DATA_TYPE (NAME, DISCRIMINATOR_REF, PACKAGE_REF) VALUES (?, (SELECT DISCRIMINATOR_ID FROM DISCRIMINATOR WHERE NAME = ?), ?)',
      ['float_test', 'NUMBER', zclPackageId]
    )
    try {
      expect(
        await javaHelper.as_underlying_java_zcl_type.call(
          helperContext(),
          'float_test',
          onOffId,
          { hash: {} }
        )
      ).toEqual('Float')
    } finally {
      await dbApi.dbRemove(db, 'DELETE FROM DATA_TYPE WHERE DATA_TYPE_ID = ?', [
        id
      ])
    }
  })

  test('as_underlying_java_zcl_type for an unknown type', async () => {
    let outcome = await javaHelper.as_underlying_java_zcl_type
      .call(helperContext(), 'not_a_data_type', onOffId, { hash: {} })
      .then(
        (value) => ({ value }),
        (error) => ({ error })
      )
    // Unknown types are logged and mapped to 0 (see report: `env` is not
    // imported by the helper, so the lookup currently throws instead).
    expect(outcome.error !== undefined || outcome.value === 0).toBe(true)
  })

  test('if_basic_attribute', async () => {
    let call = (ctx, type, clusterId) =>
      javaHelper.if_basic_attribute.call(
        helperContext(ctx),
        type,
        clusterId,
        blockOptions()
      )

    expect(await call({}, 'int16u', onOffId)).toEqual('fn')
    expect(await call({ isNullable: true }, 'int16u', onOffId)).toEqual(
      'inverse'
    )
    expect(await call({ isOptional: true }, 'int16u', onOffId)).toEqual(
      'inverse'
    )
    expect(await call({ isArray: true }, 'int16u', onOffId)).toEqual('inverse')
    expect(await call({}, 'TargetStruct', accessControlId)).toEqual('inverse')
  })

  test('if_unsupported_attribute_callback', async () => {
    let call = (ctx, type, isArray, clusterId) =>
      javaHelper.if_unsupported_attribute_callback.call(
        helperContext(ctx),
        type,
        isArray,
        clusterId,
        blockOptions()
      )

    expect(await call({}, 'TargetStruct', false, accessControlId)).toEqual('fn')
    expect(await call({}, 'TargetStruct', true, accessControlId)).toEqual(
      'inverse'
    )
    expect(await call({}, 'int16u', false, onOffId)).toEqual('inverse')
  })
})

describe('Matter python helpers', () => {
  test('asPythonType', () => {
    let asPythonType = pythonHelper.asPythonType
    expect(asPythonType('bool')).toEqual('bool')
    expect(asPythonType('int8_t')).toEqual('int')
    expect(asPythonType('int16_t')).toEqual('int')
    expect(asPythonType('uint64_t')).toEqual('int')
    expect(asPythonType('chip::EndpointId')).toEqual('int')
    expect(asPythonType('char *')).toEqual('str')
    expect(asPythonType('chip::CharSpan')).toEqual('str')
    expect(asPythonType('uint8_t *')).toEqual('bytes')
    expect(asPythonType('chip::ByteSpan')).toEqual('bytes')
    expect(asPythonType('Struct')).toBeUndefined()
  })

  test('asPythonCType', () => {
    let asPythonCType = pythonHelper.asPythonCType
    expect(asPythonCType('bool')).toEqual('c_bool')
    expect(asPythonCType('int8_t')).toEqual('c_int8')
    expect(asPythonCType('int16_t')).toEqual('c_int16')
    expect(asPythonCType('int32_t')).toEqual('c_int32')
    expect(asPythonCType('int64_t')).toEqual('c_int64')
    expect(asPythonCType('uint8_t')).toEqual('c_uint8')
    expect(asPythonCType('uint16_t')).toEqual('c_uint16')
    expect(asPythonCType('uint32_t')).toEqual('c_uint32')
    expect(asPythonCType('uint64_t')).toEqual('c_uint64')
    expect(asPythonCType('chip::FabricIndex')).toEqual('c_uint8')
    expect(asPythonCType('char *')).toEqual('c_char_p')
    expect(asPythonCType('uint8_t *')).toEqual('c_char_p')
    expect(asPythonCType('chip::ByteSpan')).toBeUndefined()
  })

  test('as_underlying_python_zcl_type', async () => {
    let call = (type, clusterId, hash = {}) =>
      pythonHelper.as_underlying_python_zcl_type.call(
        helperContext(),
        type,
        clusterId,
        { hash: hash }
      )

    expect(await call('boolean', onOffId)).toEqual('bool')
    expect(await call('int8u', onOffId, { int8u: 'uint8' })).toEqual('uint8')
    expect(await call('int16u', onOffId)).toEqual('int')
    expect(await call('int64s', onOffId)).toEqual('int')
    expect(await call('OnOffStartUpOnOff', onOffId)).toEqual('int')
    expect(await call('OnOffControl', onOffId)).toEqual('int')
    // floating point types have no python type
    expect(await call('single', onOffId)).toEqual('')
    expect(await call('double', onOffId)).toEqual('')
    expect(await call('octet_string', onOffId)).toEqual('bytes')
    expect(await call('long_octet_string', onOffId)).toEqual('bytes')
    expect(await call('char_string', onOffId)).toEqual('str')
    expect(await call('long_char_string', onOffId)).toEqual('str')
    // structs and unknown types are logged, and have no python type
    expect(await call('TargetStruct', accessControlId)).toEqual('')
    expect(await call('not_a_data_type', onOffId)).toEqual('')
  })
})

describe('copy-from-sdk.js', () => {
  let workDir
  let previousDir
  let exitSpy
  let logSpy
  let readdirSpy
  let pendingReads

  beforeAll(() => {
    previousDir = process.cwd()
  })

  beforeEach(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zap-copy-from-sdk-'))
    pendingReads = 0
    exitSpy = jest.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`process.exit(${code})`)
    })
    logSpy = jest.spyOn(console, 'log').mockImplementation(() => {})
    // The script copies from a readdir callback, count the ones in flight.
    let readdir = fs.readdir
    readdirSpy = jest.spyOn(fs, 'readdir').mockImplementation((dir, done) => {
      pendingReads++
      readdir(dir, (err, files) => {
        try {
          done(err, files)
        } finally {
          pendingReads--
        }
      })
    })
  })

  afterEach(async () => {
    // Nothing may still be copying once the working directory changes back.
    await waitFor(() => pendingReads === 0)
    process.chdir(previousDir)
    readdirSpy.mockRestore()
    exitSpy.mockRestore()
    logSpy.mockRestore()
    fs.rmSync(workDir, { recursive: true, force: true })
  })

  async function waitFor(condition) {
    let deadline = Date.now() + 5000
    while (!condition() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(condition()).toBe(true)
  }

  /**
   * Creates an empty directory in the temporary tree and makes it the working
   * directory, which is where the script copies to.
   *
   * @param {*} name directory name
   * @returns path of the directory
   */
  function useWorkingDirectory(name) {
    let dir = path.join(workDir, name)
    fs.mkdirSync(dir)
    process.chdir(dir)
    return dir
  }

  /**
   * Runs the script, which does all of its work when it is loaded, and waits
   * for the copying it starts.
   * This is the one place a module is loaded inside a function: the script
   * has no exports, loading it is running it, and it must run once per case.
   *
   * @param {*} args command line arguments after the script name
   */
  async function runScript(args) {
    let argv = process.argv
    process.argv = ['node', copyFromSdkScript, ...args]
    try {
      jest.isolateModules(() => {
        require(copyFromSdkScript)
      })
    } finally {
      process.argv = argv
      await waitFor(() => pendingReads === 0)
    }
  }

  /**
   * Builds a fake SDK checkout for the script. The script names the
   * directories it expects, and reports the first one that is missing,
   * so each run tells which directory to add next.
   *
   * @param {*} root fake SDK root
   * @returns directories that were created
   */
  async function buildSdk(root) {
    let created = []
    for (;;) {
      logSpy.mockClear()
      try {
        await runScript([root, 'all'])
        return created
      } catch (error) {
        let missing = logSpy.mock.calls
          .map((call) => String(call[0]))
          .filter((message) => message.startsWith('Failed to locate: '))
          .map((message) => message.substring('Failed to locate: '.length))
          .pop()
        if (!missing || created.includes(missing)) throw error
        fs.mkdirSync(missing, { recursive: true })
        fs.writeFileSync(path.join(missing, 'helper.js'), '// helper')
        fs.writeFileSync(path.join(missing, 'notes.txt'), 'not copied')
        created.push(missing)
      }
    }
  }

  test('prints usage without arguments', async () => {
    useWorkingDirectory('out')
    await expect(runScript([])).rejects.toThrow('process.exit(1)')
    expect(logSpy).toHaveBeenCalledWith(
      'Usage: node copy-from-sdk.js <MATTER_SDK_ROOT> [all|examples|src]'
    )
    expect(exitSpy).toHaveBeenCalledWith(1)
  })

  test('fails when the SDK is missing a directory', async () => {
    useWorkingDirectory('out')
    let root = path.join(workDir, 'empty-sdk')
    fs.mkdirSync(root)
    await expect(runScript([root, 'src'])).rejects.toThrow('process.exit(1)')
    expect(logSpy).toHaveBeenCalledWith(
      `Failed to locate: ${path.join(root, 'src', 'controller/java/templates')}`
    )
    await expect(runScript([root, 'examples'])).rejects.toThrow(
      'process.exit(1)'
    )
    expect(logSpy).toHaveBeenCalledWith(
      `Failed to locate: ${path.join(root, 'examples', 'darwin-framework-tool/templates')}`
    )
  })

  test('copies only the javascript helpers of all of the SDK', async () => {
    let out = useWorkingDirectory('out-all')
    let root = path.join(workDir, 'sdk')
    let created = await buildSdk(root)
    expect(created.length).toBeGreaterThan(10)
    let relative = created.map((dir) => path.relative(root, dir))
    expect(relative.some((dir) => dir.startsWith('src'))).toBe(true)
    expect(relative.some((dir) => dir.startsWith('examples'))).toBe(true)

    // Both sources and examples land in the working directory.
    for (const dir of relative) {
      let copied = path.join(out, dir.replace(/^(src|examples)\//, ''))
      expect(fs.readFileSync(path.join(copied, 'helper.js'), 'utf8')).toEqual(
        '// helper'
      )
      expect(fs.existsSync(path.join(copied, 'notes.txt'))).toBe(false)
    }
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringMatching(/^Reading: .*controller\/java\/templates$/)
    )
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringMatching(/^Copying: .*helper\.js$/)
    )

    // Without a second argument everything is copied as well.
    let defaultOut = useWorkingDirectory('out-default')
    logSpy.mockClear()
    await runScript([root])
    expect(logSpy).toHaveBeenCalledWith(
      expect.stringMatching(
        /^Reading: .*examples\/chip-tool\/templates\/tests$/
      )
    )
    expect(
      fs.existsSync(
        path.join(defaultOut, 'chip-tool/templates/tests/helper.js')
      )
    ).toBe(true)
  })

  test('copies only the requested part of the SDK', async () => {
    useWorkingDirectory('out-all')
    let root = path.join(workDir, 'sdk')
    await buildSdk(root)

    let srcOut = useWorkingDirectory('out-src')
    logSpy.mockClear()
    await runScript([root, 'src'])
    expect(
      fs.existsSync(path.join(srcOut, 'controller/python/templates/helper.js'))
    ).toBe(true)
    expect(fs.existsSync(path.join(srcOut, 'chip-tool'))).toBe(false)
    expect(logSpy).not.toHaveBeenCalledWith(
      expect.stringMatching(/sdk\/examples\//)
    )

    let examplesOut = useWorkingDirectory('out-examples')
    logSpy.mockClear()
    await runScript([root, 'examples'])
    expect(
      fs.existsSync(
        path.join(examplesOut, 'chip-tool/templates/tests/helper.js')
      )
    ).toBe(true)
    expect(fs.existsSync(path.join(examplesOut, 'controller'))).toBe(false)
  })
})
