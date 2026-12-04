/**
 *
 *    Copyright (c) 2020 Silicon Labs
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
 */

/**
 * Environment utilities for ZAP
 *
 * @module JS API: Environment utilities
 */

const path = require('path')
const os = require('os')
const fs = require('fs')
const pino = require('pino')
// Under plain Node (e.g. the pkg-built zap-cli) the electron package tries to
// download its binary on require, so only load it inside Electron.
const electron = process.versions.electron != null ? require('electron') : null
const emojiUtil = require('./emoji-util')
const zapBaseUrl = 'http://localhost:'

let saveFileFormat = 2 // This is the enabled only .zap file format
let recentFileDays = 21 // How long a .zap file stays on the config-page recent list
// True only for a launch that opens the main window. Headless commands such
// as `generate --noUi --noServer` run inside the packaged executable, where
// process.versions.electron is set, but they must not wait on a dialog.
let interactiveUi = false

/**
 * Set save file format.
 * @param {*} n
 */
function setSaveFileFormat(n) {
  saveFileFormat = n
}

/**
 * Get save file format.
 *
 * @returns saveFileFormat
 */
function defaultFileFormat() {
  return saveFileFormat
}

/**
 * Set how many days a .zap file stays on the recent-files list.
 * @param {*} n
 */
function setRecentFileDays(n) {
  let parsed = parseInt(n, 10)
  if (Number.isFinite(parsed) && parsed > 0) {
    recentFileDays = parsed
  }
}

/**
 * Get how many days a .zap file stays on the recent-files list.
 * @returns {number}
 */
function getRecentFileDays() {
  return recentFileDays
}

/**
 * Record whether this process will open the main window.
 * @param {boolean} value
 */
function setInteractiveUi(value) {
  interactiveUi = value === true
}

/**
 * Whether this process will open the main window.
 * @returns {boolean}
 */
function isInteractiveUi() {
  return interactiveUi
}

/**
 * Test ZCL metadata. Intentionally includes invalid data (duplicate commands,
 * type contradictions, etc.) so unit tests can assert package notifications.
 *
 * @returns path to zcl.json file
 */
function builtinSilabsZclMetafile() {
  return locateProjectResource('./zcl-builtin/silabs/zcl.json')
}

/**
 * Demo ZCL metadata used when opening ZAP or running `npm run zap` without
 * an explicit `--zcl` path. Should load without package errors or warnings.
 *
 * @returns path to demo zcl.json file
 */
function builtinSilabsZclDemoMetafile() {
  return locateProjectResource('./zcl-builtin/silabs-demo/zcl.json')
}

/**
 *
 * @returns path to gen-templates.json file
 */
function builtinSilabsTemplatesMetaFile() {
  return locateProjectResource('./test/gen-template/zigbee/gen-templates.json')
}

/**
 * Used to retrieve zcl-special.json by zcl reload test in zcl-loader.test.js
 *
 * @returns path to zcl-special.json file used by zcl-loader.test.js
 */
function builtinSilabsZclSpecialMetafile() {
  return locateProjectResource('./zcl-builtin/silabs/zcl-special.json')
}

/**
 *
 *
 * @returns path to general.xml file
 */
function builtinSilabsZclGeneralXmlFile() {
  return locateProjectResource('./zcl-builtin/silabs/general.xml')
}

/**
 * Used to retrieve general-special.xml by zcl reload test in zcl-loader.test.js
 *
 * @returns path to general-special.xml file used by zcl-loader.test.js
 */
function builtinSilabsSpecialZclGeneralSpecialXmlFile() {
  return locateProjectResource('./zcl-builtin/silabs/general-special.xml')
}

/**
 * Get builtin matter ZCL json file
 * @returns matter ZCL json file
 */
function builtinMatterZclMetafile() {
  return locateProjectResource('./zcl-builtin/matter/zcl.json')
}

/**
 * Get builtin matter ZCL json file
 * @returns matter ZCL json file
 */
function builtinNewMatterZclMetafile() {
  return locateProjectResource('./zcl-builtin/matter/zcl-new-data-model.json')
}

/**
 *
 * @returns path to templates.json file
 */
function builtinMatterTemplatesMetaFile() {
  return locateProjectResource('./test/gen-template/matter2/templates.json')
}

/**
 * Get builtin dotdot ZCL json file
 * @returns dotdot ZCL json file
 */
function builtinDotdotZclMetafile() {
  return locateProjectResource('./zcl-builtin/dotdot/library.xml')
}

/**
 * Get builtin Matter ZCL json file
 * @returns matter ZCL json file
 */
function builtinMatterZclMetafile2() {
  return locateProjectResource(
    './zcl-builtin/matter/zcl-with-test-extensions.json'
  )
}

/**
 * No builtin meta template file for callers that still expect "no templates".
 * The CLI fills a test template in when `--gen` is left unset; see
 * `defaultGenTemplatesForZcl`.
 *
 * @returns null
 */
function builtinTemplateMetafile() {
  return null
}

/**
 * Short names for the data models that ship inside the binary.
 *
 * A packaged zap-cli carries zcl-builtin/ inside its own snapshot, at a path
 * nobody can reasonably type. These names are how a command line asks for a
 * bundled data model without knowing where it lives.
 */
const builtinZclMetafileNames = {
  matter: './zcl-builtin/matter/zcl.json',
  zigbee: './zcl-builtin/silabs/zcl.json',
  silabs: './zcl-builtin/silabs/zcl.json',
  dotdot: './zcl-builtin/dotdot/library.xml'
}

/**
 * Short names for the generation templates that ship with this build for
 * testing and for the packaged CLI. Same idea as the ZCL short names.
 */
const builtinGenTemplateMetafileNames = {
  matter: './test/gen-template/matter/gen-test.json',
  zigbee: './test/gen-template/zigbee/gen-templates.json',
  silabs: './test/gen-template/zigbee/gen-templates.json'
}

/**
 * Resolves a bundled data model short name such as 'matter' or 'zigbee' to the
 * metafile that ships with this build. Returns null for anything that is not a
 * known name, which is how callers tell a name from a file path.
 *
 * @param {*} name
 * @returns {string|null} path to the bundled metafile, or null
 */
function builtinZclMetafileByName(name) {
  if (typeof name !== 'string') return null
  let key = name.trim().toLowerCase()
  if (!Object.prototype.hasOwnProperty.call(builtinZclMetafileNames, key)) {
    return null
  }
  return locateProjectResource(builtinZclMetafileNames[key])
}

/**
 * Resolves a bundled generation-template short name such as 'matter' or
 * 'zigbee' to the test template metafile that ships with this build.
 *
 * @param {*} name
 * @returns {string|null} path to the bundled metafile, or null
 */
function builtinGenTemplateMetafileByName(name) {
  if (typeof name !== 'string') return null
  let key = name.trim().toLowerCase()
  if (
    !Object.prototype.hasOwnProperty.call(builtinGenTemplateMetafileNames, key)
  ) {
    return null
  }
  return locateProjectResource(builtinGenTemplateMetafileNames[key])
}

/**
 * The bundled data model short names, for help text and error messages.
 *
 * @returns {string[]} sorted unique names
 */
function builtinZclMetafileNameList() {
  return [...new Set(Object.keys(builtinZclMetafileNames))].sort((a, b) =>
    a.localeCompare(b)
  )
}

/**
 * The bundled generation-template short names, for help text and error messages.
 *
 * @returns {string[]} sorted unique names
 */
function builtinGenTemplateMetafileNameList() {
  return [...new Set(Object.keys(builtinGenTemplateMetafileNames))].sort(
    (a, b) => a.localeCompare(b)
  )
}

/**
 * Picks the test generation template(s) that go with the given ZCL metafile(s)
 * when the caller did not set `--gen`. Matter ZCL gets the Matter test
 * templates; everything else gets the Zigbee ones. Multiprotocol gets both.
 *
 * @param {*} zclProperties One path/name, or an array of them.
 * @returns {string[]} absolute paths to generation template metafiles
 */
function defaultGenTemplatesForZcl(zclProperties) {
  let zcls = Array.isArray(zclProperties)
    ? zclProperties
    : zclProperties != null
      ? [zclProperties]
      : []
  let paths = new Set()
  for (let zcl of zcls) {
    if (zcl == null) continue
    let normalized = String(zcl).toLowerCase().replace(/\\/g, '/')
    let isMatter =
      normalized.includes('/matter/') ||
      normalized.endsWith('/matter') ||
      normalized === 'matter' ||
      /matter\/zcl[^/]*\.json$/.test(normalized)
    paths.add(builtinGenTemplateMetafileByName(isMatter ? 'matter' : 'zigbee'))
  }
  if (paths.size === 0) {
    paths.add(builtinGenTemplateMetafileByName('zigbee'))
  }
  return [...paths]
}

const environmentVariable = {
  logLevel: {
    name: 'ZAP_LOGLEVEL',
    description: 'Sets the log level. If unset, then default is: warn.'
  },
  uniqueStateDir: {
    name: 'ZAP_TEMPSTATE',
    description:
      'If set to 1, then instead of .zap, a unique temporary state directory will be created.'
  },
  stateDir: {
    name: 'ZAP_DIR',
    description:
      'Sets a state directory. Can be overriden by --stateDirectory option. If unset, default is: ~/.zap'
  },
  skipPostGen: {
    name: 'ZAP_SKIP_POST_GENERATION',
    description:
      'If there is a defined post-generation action for zap, you can set this to variable to 1 to skip it.'
  },
  reuseZapInstance: {
    name: 'ZAP_REUSE_INSTANCE',
    description:
      'If set to 1, default behavior of zap will be to reuse existing instance.'
  },
  cleanupDelay: {
    name: 'ZAP_CLEANUP_DELAY',
    description:
      'Amount of millisecons zap will wait for cleanups to perform. This is workaround for some SQLite bug. If unset, default is: 1500'
  },
  zapGenerationLog: {
    name: 'ZAP_GENERATION_LOG',
    description:
      'Points to a JSON file, which will be used to log every generation performed.'
  },
  jenkinsHome: {
    name: 'JENKINS_HOME',
    description:
      'When this env variable is present, zap will assume Jenkins environment. That will assume ZAP_TEMPSTATE and ZAP_SKIP_POST_GENERATION to be 1 by default.'
  },
  saveFileFormat: {
    name: 'ZAP_SAVE_FILE_FORMAT',
    description: `Overrides a default saved zap file format, ${defaultFileFormat()}. It should be an integer number 0 or greater. This only affects file saving.`
  },
  recentFileDays: {
    name: 'ZAP_RECENT_FILE_DAYS',
    description:
      'Default number of days a .zap file stays on the recent-files list on the config page. A value chosen on the config page takes precedence. Default: 21'
  }
}

// builtin pino levels: trace=10, debug=20, info=30, warn=40
const pinoOptions = {
  name: 'zap',
  level: process.env[environmentVariable.logLevel.name] || 'info', // This sets the default log level. If you set this, to say `sql`, then you will get SQL queries.
  customLevels: {
    fatal: 60,
    error: 50,
    warn: 40,
    info: 30,
    ipc: 27,
    browser: 25,
    sql: 22,
    debug: 20,
    trace: 10,
    all: 1
  },
  timestamp: pino.stdTimeFunctions.isoTime
}

// Basic environment tie-ins
let pino_logger = pino(pinoOptions)

let explicit_logger_set = false
let httpStaticContentPath = path.join(__dirname, '../../../spa')
let versionObject = null
let applicationStateDirectory = null

let file_pino_logger = pino(
  pinoOptions,
  pino.destination({ dest: path.join(appDirectory(), 'zap.log'), sync: true })
)

/**
 * Set up the devlopment environment.
 */
function setDevelopmentEnv() {
  // @ts-ignore
  process.env.DEV = true
  // @ts-ignore
  global.__statics = path.join('src', 'statics').replace(/\\/g, '\\\\')
  httpStaticContentPath = path.join(__dirname, '../../spa')
  // @ts-ignore
  global.__backend = path.join(__dirname, '../').replace(/\\/g, '\\\\')
}

/**
 * Set up the production environment.
 */
function setProductionEnv() {
  // @ts-ignore
  global.__statics = path.join(__dirname, 'statics').replace(/\\/g, '\\\\')
  // @ts-ignore
  global.__backend = path.join(__dirname, '../').replace(/\\/g, '\\\\')
  httpStaticContentPath = path
    .join(__dirname, '../../../spa')
    .replace(/\\/g, '\\\\')
}

/**
 * set explicit_logger_set
 */
function logInitStdout() {
  if (!explicit_logger_set) {
    pino_logger = pino(pinoOptions, pino.destination(1))
    explicit_logger_set = true
  }
}

/**
 * Create zap.log file for logging.
 */
function logInitLogFile() {
  if (!explicit_logger_set) {
    pino_logger = pino(
      pinoOptions,
      pino.destination(path.join(appDirectory(), 'zap.log'))
    )
    explicit_logger_set = true
  }
}

/**
 * Set the state directory. This method is intended to be called
 * only at the application startup, when CLI args are being parsed.
 * This method honors '~/' being the first characters in its argument.
 *
 * @param {*} path Absolute path. Typically '~/.zap'.
 */
function setAppDirectory(directoryPath) {
  let appDir
  if (directoryPath.startsWith('~/')) {
    appDir = path.join(os.homedir(), directoryPath.substring(2))
  } else {
    appDir = directoryPath
  }
  if (!fs.existsSync(appDir)) {
    fs.mkdirSync(appDir, { recursive: true })
  }
  applicationStateDirectory = appDir
  return applicationStateDirectory
}

/**
 * Returns an app directory. It creates it, if it doesn't exist
 *
 * @returns state directory, which is guaranteed to be already existing
 */
function appDirectory() {
  if (applicationStateDirectory == null) {
    let appDir = path.join(os.homedir(), '.zap')
    if (!fs.existsSync(appDir)) {
      fs.mkdirSync(appDir, { recursive: true })
    }
    applicationStateDirectory = appDir
    return appDir
  }
  return applicationStateDirectory
}

/**
 * Get path to icons directory.
 *
 * @returns path to icons directory
 */
function iconsDirectory() {
  // @ts-ignore
  return path.join(global.__backend, '/icons')
}

/**
 * Get path to sqlite schema file.
 *
 * @returns path to sqlite schema file
 */
function schemaFile() {
  // @ts-ignore
  return path.join(global.__backend, '/db/zap-schema.sql')
}

/**
 * Get sqlite file path relative to app directory.
 *
 * @param {*} filename
 * @returns sqlite file path
 */
function sqliteFile(filename = 'zap') {
  return path.join(appDirectory(), `${filename}.sqlite`)
}

/**
 * Get sqlite test file name.
 *
 * @param {*} id
 * @param {*} deleteExistingFile
 * @returns sqlite test file name
 */
function sqliteTestFile(id, deleteExistingFile = true) {
  let dir = path.join(__dirname, '../../test/.zap')
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir)
  }
  let fileName = path.join(dir, `test-${id}.sqlite`)
  if (deleteExistingFile && fs.existsSync(fileName)) fs.unlinkSync(fileName)
  return fileName
}

/**
 * Returns a version as a single on-line string.
 *
 */
function zapVersionAsString() {
  let vo = zapVersion()
  return `ver. ${vo.version}, featureLevel ${vo.featureLevel}, commit: ${
    vo.hash
  } from ${vo.date}, mode: ${vo.source ? 'source' : 'binary'}, exe: ${vo.exe}`
}

/**
 * This function locates a resource in the project, such as various
 * JSON files and zcl-builtin stuff.
 *
 * It needs to adapt to a change in path that can occur when
 * things are copied into the dist/ directory.
 *
 * @param filePath
 * @returns located project resource
 */
function locateProjectResource(filePath) {
  if (fs.existsSync(path.join(__dirname, '../../zcl-builtin/'))) {
    return path.join(__dirname, '../../', filePath)
  } else if (fs.existsSync(path.join(__dirname, '../../../zcl-builtin/'))) {
    return path.join(__dirname, '../../../', filePath)
  } else {
    throw new Error(
      `Zap integrity error: can not locate resource: ${filePath}.`
    )
  }
}
/**
 * Returns the zap version.
 *
 * @returns zap version, which is an object that
 * contains 'version', 'featureLevel', 'hash', 'timestamp' and 'date'
 */
function zapVersion() {
  if (versionObject == null) {
    versionObject = {
      version: '',
      featureLevel: 0,
      hash: 0,
      timestamp: 0,
      date: '',
      exe: process.argv0
    }
    try {
      let p = require(locateProjectResource('./apack.json'))
      versionObject.featureLevel = p.featureLevel
    } catch (err) {
      logError('Could not retrieve featureLevel from apack.json')
      versionObject.featureLevel = 0
    }

    try {
      let ver = require(locateProjectResource('./.version.json'))
      versionObject.hash = ver.hash
      versionObject.timestamp = ver.timestamp
      versionObject.date = ver.date
      versionObject.version = ver.zapVersion
    } catch {
      logError('Could not retrieve version from .version.json')
    }

    try {
      let readme = locateProjectResource('./README.md')
      if (fs.existsSync(readme)) {
        versionObject.source = true
      }
    } catch (err) {
      console.log(err)
      logError('Could not identify source vs binary mode.')
    }
  }
  return versionObject
}

/**
 * Get zapBaseUrl.
 *
 * @returns zapBaseUrl
 */
function baseUrl() {
  return zapBaseUrl
}

/**
 * Prints the data to stderr, without much fuss.
 * @param msg
 */
function printToStderr(msg) {
  console.error(msg)
}

/**
 * Base level common logger.
 *
 * @param {*} level
 * @param {*} msg
 * @param {*} err
 */
function log(level, msg, err = null) {
  let objectToLog = {
    msg: msg
  }
  if (err != null) {
    objectToLog.err = err
    // @ts-ignore
    objectToLog.err.alert = emojiUtil.isEmojiDisabled() ? '' : '⛔'
  }
  pino_logger[level](objectToLog)
}

/**
 * Info level message.
 *
 * @param {*} msg
 * @param {*} err
 */
function logInfo(msg, err = null) {
  log('info', msg, err)
}

/**
 * Error level message.
 *
 * @param {*} msg
 * @param {*} err
 */
function logError(msg, err = null) {
  log('error', msg, err)
}

/**
 * Warning level message.
 *
 * @param {*} msg
 * @param {*} err
 */
function logWarning(msg, err = null) {
  log('warn', msg, err)
}

/**
 * Sql level message.
 *
 * @param {*} msg
 * @param {*} err
 */
function logSql(msg, query, args) {
  if (query == null) {
    log('sql', msg)
  } else {
    // If you want a printout of all the queries for someting,
    // you can uncomment this next line. This is sometimes useful
    // in development environment to build a map of which queries
    // are bottlenecks, so they should be cached.
    //console.log(`SQL: ${query.replace(/\s/g, ' ')}`)
    log('sql', `${msg} => ${query}: ${args}`)
  }
}

/**
 * Browser level message.
 *
 * @param {*} msg
 * @param {*} err
 */
function logBrowser(msg, err = null) {
  log('browser', msg, err)
}

/**
 * IPC level message.
 *
 * @param {*} msg
 * @param {*} err
 */
function logIpc(msg, err = null) {
  log('ipc', msg, err)
}

/**
 * Debug level message.
 *
 * @param {*} msg
 * @param {*} err
 */
function logDebug(msg, err = null) {
  log('debug', msg, err)
}

/**
 * Log Warning level message to zap.log file.
 *
 * @param {*} msg
 */
function logWarningToFile(msg) {
  let objectToLog = {
    msg: msg
  }
  file_pino_logger.warn(objectToLog)
}

/**
 * Returns true if major or minor component of versions is different.
 *
 * @param {*} versionsArray
 * @param {*} providedVersion
 * @returns boolean
 */
function isMatchingVersion(versionsArray, providedVersion) {
  let ret = false
  let v2 = providedVersion.split('.')
  versionsArray.forEach((element) => {
    let v1 = element.split('.')
    if (v1.length != 3 || v2.length != 3) return

    if (v1[0] != 'x' && v1[0] != v2[0]) return
    if (v1[1] != 'x' && v1[1] != v2[1]) return
    if (v1[2] != 'x' && v1[2] != v2[2]) return

    ret = true
  })

  return ret
}

/**
 * True when running inside a packaged Electron binary.
 * Node/Electron versions are fixed at build time there, so version
 * warnings are not actionable for the user.
 *
 * @returns {boolean}
 */
function isPackagedElectronApp() {
  if (process.versions.electron == null) {
    return false
  }
  return electron?.app?.isPackaged === true
}

/**
 * Returns true if versions of node and electron are matching.
 * If versions are not matching, it  prints out a warning
 * and returns false.
 * Skipped for packaged Electron binaries (runtime is fixed at build time).
 *
 * @returns true or false, depending on match
 */
function versionsCheck() {
  if (isPackagedElectronApp()) {
    return true
  }
  let expectedNodeVersion = [
    'v14.x.x',
    'v16.x.x',
    'v18.x.x',
    'v20.x.x',
    'v22.x.x',
    'v24.x.x'
  ]
  let expectedElectronVersion = [
    '17.4.x',
    '18.x.x',
    '24.x.x',
    '27.x.x',
    '31.x.x',
    '41.x.x'
  ]
  let nodeVersion = process.version
  let electronVersion = process.versions.electron
  let ret = true
  // These are warnings, so they go to stderr: commands that print a machine
  // readable result on stdout have to stay pipe-friendly.
  if (!isMatchingVersion(expectedNodeVersion, nodeVersion)) {
    ret = false
    printToStderr(`Expected node versions: ${expectedNodeVersion}`)
    printToStderr(`Provided node version: ${nodeVersion}`)
    printToStderr(
      'WARNING: you are using different node version than recommended.'
    )
  }
  if (
    electronVersion != null &&
    !isMatchingVersion(expectedElectronVersion, electronVersion)
  ) {
    ret = false
    printToStderr(`Expected electron version: ${expectedElectronVersion}`)
    printToStderr(`Provided electron version: ${electronVersion}`)
    printToStderr(
      'WARNING: you are using different electron version that recommended.'
    )
  }
  return ret
}

/**
 * Returns path to HTTP static content while taking into account DEV / PROD modes.
 *
 * @returns full path to HTTP static content
 */
function httpStaticContent() {
  return httpStaticContentPath
}

/**
 * Format a message with emoji if enabled, without if disabled.
 * @param {string} emoji - the emoji character
 * @param {string} message - the text message
 * @returns {string} formatted message
 */
function formatEmojiMessage(emoji, message) {
  if (emojiUtil.isEmojiDisabled()) {
    return message
  }
  return `${emoji} ${message}`
}

// Complete exports for all functions
exports.environmentVariable = environmentVariable
exports.setSaveFileFormat = setSaveFileFormat
exports.defaultFileFormat = defaultFileFormat
exports.setRecentFileDays = setRecentFileDays
exports.getRecentFileDays = getRecentFileDays
exports.setInteractiveUi = setInteractiveUi
exports.isInteractiveUi = isInteractiveUi
exports.builtinSilabsZclMetafile = builtinSilabsZclMetafile
exports.builtinSilabsZclDemoMetafile = builtinSilabsZclDemoMetafile
exports.builtinSilabsZclSpecialMetafile = builtinSilabsZclSpecialMetafile
exports.builtinSilabsZclGeneralXmlFile = builtinSilabsZclGeneralXmlFile
exports.builtinSilabsSpecialZclGeneralSpecialXmlFile =
  builtinSilabsSpecialZclGeneralSpecialXmlFile
exports.builtinMatterZclMetafile = builtinMatterZclMetafile
exports.builtinNewMatterZclMetafile = builtinNewMatterZclMetafile
exports.builtinDotdotZclMetafile = builtinDotdotZclMetafile
exports.builtinMatterZclMetafile2 = builtinMatterZclMetafile2
exports.builtinTemplateMetafile = builtinTemplateMetafile
exports.builtinZclMetafileByName = builtinZclMetafileByName
exports.builtinZclMetafileNameList = builtinZclMetafileNameList
exports.builtinGenTemplateMetafileByName = builtinGenTemplateMetafileByName
exports.builtinGenTemplateMetafileNameList = builtinGenTemplateMetafileNameList
exports.defaultGenTemplatesForZcl = defaultGenTemplatesForZcl
exports.builtinSilabsTemplatesMetaFile = builtinSilabsTemplatesMetaFile
exports.builtinMatterTemplatesMetaFile = builtinMatterTemplatesMetaFile
exports.setDevelopmentEnv = setDevelopmentEnv
exports.setProductionEnv = setProductionEnv
exports.logInitStdout = logInitStdout
exports.logInitLogFile = logInitLogFile
exports.setAppDirectory = setAppDirectory
exports.appDirectory = appDirectory
exports.iconsDirectory = iconsDirectory
exports.schemaFile = schemaFile
exports.sqliteFile = sqliteFile
exports.sqliteTestFile = sqliteTestFile
exports.zapVersionAsString = zapVersionAsString
exports.locateProjectResource = locateProjectResource
exports.zapVersion = zapVersion
exports.baseUrl = baseUrl
exports.printToStderr = printToStderr
exports.log = log
exports.logInfo = logInfo
exports.logError = logError
exports.logWarning = logWarning
exports.logSql = logSql
exports.logBrowser = logBrowser
exports.logIpc = logIpc
exports.logDebug = logDebug
exports.logWarningToFile = logWarningToFile
exports.isMatchingVersion = isMatchingVersion
exports.versionsCheck = versionsCheck
exports.httpStaticContent = httpStaticContent
exports.formatEmojiMessage = formatEmojiMessage
