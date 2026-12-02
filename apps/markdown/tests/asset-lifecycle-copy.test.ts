// @vitest-environment node
import { imageCopyContract } from '../../../packages/electron-utils/tests/helpers/image-copy-contract'
import * as assets from '../src/main/asset-lifecycle'

imageCopyContract('md', '![manual](images/manual.png)', assets)
