import { defineConfig } from 'cypress'
import { Mode } from './cypress/support/mode.js'

export default defineConfig({
  viewportWidth: 1080,
  viewportHeight: 920,
  video: false,
  e2e: {
    baseUrl: 'http://localhost:9070',
    setupNodeEvents(on, config) {
      // Only load coverage plugin when CYPRESS_COVERAGE is set
      if (process.env.CYPRESS_COVERAGE) {
        require('@cypress/code-coverage/task')(on, config)
      }

      const mode = config.env.mode || Mode.zigbee

      // Use glob patterns for each mode - Cypress handles file discovery
      if (mode === Mode.zigbee) {
        config.specPattern = 'cypress/e2e/**/*.cy.js'
        config.excludeSpecPattern = [
          ...(config.excludeSpecPattern || []),
          '**/matter/**',
          '**/multiprotocol/**',
          '**/silabs-demo/**'
        ]
      } else if (mode === Mode.matter) {
        config.specPattern = 'cypress/e2e/**/*.cy.js'
        config.excludeSpecPattern = [
          ...(config.excludeSpecPattern || []),
          '**/zigbee/**',
          '**/multiprotocol/**',
          '**/silabs-demo/**'
        ]
      } else if (mode === Mode.multiprotocol) {
        config.specPattern = 'cypress/e2e/**/*.cy.js'
        config.excludeSpecPattern = [
          ...(config.excludeSpecPattern || []),
          '**/zigbee/**',
          '**/matter/**',
          '**/silabs-demo/**'
        ]
      } else if (mode === Mode.silabsdemo) {
        // Only run the silabs-demo-specific specs; exclude the regular ui suite
        // because those run against a different ZCL server.
        config.specPattern = 'cypress/e2e/silabs-demo/**/*.cy.js'
      }

      return config
    },
    testIsolation: false,
    excludeSpecPattern: [
      '**/file_open.spec.js',
      '**/*.test.js',
      '**/*.xml',
      '**/*.zap',
      '**/custom_xml.spec.js',
      '**/check-cluster-attributes-singleton-in-zigbee-mode.spec.js'
    ]
  }
})
