export interface ProjectBlockMeta {
  name: string;
  groupPath: string[];
  language: string;
  blockType?: string;
  modifiedDate: string;
  consistent?: boolean;
  number?: string;
  isKnowHowProtected?: boolean;
  isSafety?: boolean;
}

export interface TypeMeta {
  name: string;
  groupPath: string[];
  typeKind?: string;
  modifiedDate?: string;
  consistent?: boolean;
}

export interface TagTableMeta {
  name: string;
  groupPath: string[];
  isDefault?: boolean;
  modifiedDate?: string;
  tagCount?: number;
}

export interface WatchTableMeta {
  name: string;
  groupPath: string[];
  entryCount?: number;
  consistent?: boolean;
}

export interface SoftwareUnitMeta {
  name: string;
  kind: 'unit' | 'safety' | string;
  blocks: ProjectBlockMeta[];
  types: TypeMeta[];
  tagTables: TagTableMeta[];
}

export interface HmiScreenMeta {
  name: string;
  groupPath: string[];
}

export interface HmiTagTableMeta {
  name: string;
  groupPath: string[];
  tagCount?: number;
}

export interface HmiAlarmMeta {
  name: string;
  kind?: string;
}

export interface HmiSoftwareMeta {
  name: string;
  deviceName?: string;
  itemName?: string;
  kind: 'classic' | 'unified' | string;
  screens: HmiScreenMeta[];
  tagTables: HmiTagTableMeta[];
  alarms: HmiAlarmMeta[];
  scripts: HmiScreenMeta[];
  connections: Array<{ name: string }>;
}

export interface LibraryItem {
  name: string;
  kind?: string;
}

export interface LibraryFolder {
  name: string;
  path?: string[];
  items?: Array<LibraryItem | LibraryFolder>;
}

export interface LibraryDescriptor {
  name: string;
  libraryClass?: string;
  path?: string;
  typeFolders?: LibraryFolder | null;
  masterCopyFolders?: LibraryFolder | null;
}

export interface NamedMeta {
  name: string;
  groupPath?: string[];
  itemKind?: string;
  kind?: string;
}

export interface DeviceMeta {
  name: string;
  displayName?: string;
  typeName?: string;
}

export interface ProjectObjects {
  projectName?: string;
  projectPath?: string;
  plc: string;
  plcs?: string[];
  blocks: ProjectBlockMeta[];
  types?: TypeMeta[];
  tagTables?: TagTableMeta[];
  watchTables?: WatchTableMeta[];
  forceTables?: WatchTableMeta[];
  technologyObjects?: NamedMeta[];
  alarmTextLists?: NamedMeta[];
  softwareUnits?: SoftwareUnitMeta[];
  hmi?: HmiSoftwareMeta[];
  projectLibrary?: LibraryDescriptor | null;
  globalLibraries?: LibraryDescriptor[];
  devices?: DeviceMeta[];
}

export function isLibraryFolder(value: LibraryItem | LibraryFolder): value is LibraryFolder {
  return Array.isArray((value as LibraryFolder).items);
}
