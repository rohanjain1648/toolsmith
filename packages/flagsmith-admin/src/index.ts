export { FlagsmithAdmin, FlagsmithApiError, type FlagsmithAdminOptions } from './client';
export {
  CONTROL_VARIANT,
  interpretResults,
  LOSE_THRESHOLD,
  SRM_THRESHOLD,
  WIN_THRESHOLD,
  type MetricView,
  type ResultsView,
  type VariantView,
} from './results';
export { setupExperiment, type ExperimentSetupSpec, type SetupState } from './setup';
export { planShip, ShipError, shipWinner, type ShipErrorCode, type ShipReport, type ShipStep } from './ship';
export { DEFAULT_STATE_PATH, readState, writeState } from './state';
export type * from './types';
