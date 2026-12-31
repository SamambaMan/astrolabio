/**
 * Convenience aliases over the GENERATED contract types (src/api/schema.ts).
 * Never hand-write API shapes: run `npm run gen:api` after the contract changes.
 */
import type { components, paths } from './schema';

export type Schemas = components['schemas'];
export type ApiPaths = paths;

export type Frame = Schemas['Frame'];
export type EphemerisMode = Schemas['EphemerisMode'];
export type AspectOrbs = Schemas['AspectOrbs'];
export type Meta = Schemas['Meta'];
export type BodyName = Schemas['BodyName'];
export type ChironUnavailableReason = Schemas['ChironUnavailableReason'];
export type HouseSystem = Schemas['HouseSystem'];
export type OffsetPreference = Schemas['OffsetPreference'];
export type EclipticConstellation = Schemas['EclipticConstellation'];
export type ConstellationName = Schemas['ConstellationName'];
export type AspectType = Schemas['AspectType'];
export type AspectParticipant = Schemas['AspectParticipant'];
export type ApiErrorCode = Schemas['ApiErrorCode'];

export type BirthInput = Schemas['BirthInput'];
export type ResolvedBirth = Schemas['ResolvedBirth'];
export type ChartRequest = Schemas['ChartRequest'];
export type BodyPosition = Schemas['BodyPosition'];
export type Angles = Schemas['Angles'];
export type HouseCusp = Schemas['HouseCusp'];
export type Aspect = Schemas['Aspect'];
export type Dignity = Schemas['Dignity'];
export type ConstellationSector = Schemas['ConstellationSector'];
export type StarPosition = Schemas['StarPosition'];
export type SkyBlock = Schemas['SkyBlock'];
export type ChartResponse = Schemas['ChartResponse'];

export type IngressEntry = Schemas['IngressEntry'];
export type IngressResponse = Schemas['IngressResponse'];

export type ConstellationInfo = Schemas['ConstellationInfo'];
export type ConstellationsResponse = Schemas['ConstellationsResponse'];
export type CapabilitiesResponse = Schemas['CapabilitiesResponse'];

export type GeocodeResult = Schemas['GeocodeResult'];
export type GeocodeResponse = Schemas['GeocodeResponse'];

export type HealthResponse = Schemas['HealthResponse'];
export type ApiErrorResponse = Schemas['ApiErrorResponse'];
export type ValidationErrorDetail = Schemas['ValidationErrorDetail'];
export type ValidationErrorResponse = Schemas['ValidationErrorResponse'];
