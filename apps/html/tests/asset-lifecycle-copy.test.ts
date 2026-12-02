// @vitest-environment node
import { imageCopyContract } from '../../../packages/electron-utils/tests/helpers/image-copy-contract'
import * as assets from '../src/main/asset-lifecycle'

imageCopyContract('html', '<img src="images/manual.png">', assets)
