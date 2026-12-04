/*
Copyright 2026 Adobe. All rights reserved.
This file is licensed to you under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License. You may obtain a copy
of the License at http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software distributed under
the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
OF ANY KIND, either express or implied. See the License for the specific language
governing permissions and limitations under the License.
SPDX-License-Identifier: Apache-2.0
*/

export function parseSetupArgs(args, { update = false } = {}) {
  const values = new Set(update ? ['--project', '--agent'] :
    ['--project', '--agent', '--install-type', '--environment'])
  const options = {}
  const allowedValues = {
    '--agent': ['claude-code', 'github-copilot'],
    '--install-type': ['fresh', 'existing'],
    '--environment': ['warden', 'markshust', 'cloud', 'bare-metal'],
  }
  for (let i = 0; i < args.length; i++) {
    const flag = args[i]
    if (values.has(flag)) {
      if (!args[i + 1] || args[i + 1].startsWith('-')) throw new Error(`Missing value for ${flag}`)
      if (options[flag] !== undefined) throw new Error(`Duplicate flag: ${flag}`)
      const value = args[++i]
      if (allowedValues[flag] && !allowedValues[flag].includes(value)) {
        throw new Error(`Invalid value for ${flag}: ${JSON.stringify(value)}`)
      }
      options[flag] = value
    } else {
      throw new Error(`Unknown flag or argument: ${flag}`)
    }
  }
  return options
}
