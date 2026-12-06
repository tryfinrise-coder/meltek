import type { IconType } from 'react-icons';
import {
  HiOutlineArchive, HiOutlineCube, HiOutlineLocationMarker, HiOutlineOfficeBuilding,
  HiOutlinePuzzle, HiOutlineScale, HiOutlineTruck, HiOutlineUserGroup,
} from 'react-icons/hi';
import type { MasterKind } from '@meltek/schema';

/** One icon per master, shared by the side menu, the overview and each list. */
export const MASTER_ICON: Record<MasterKind, IconType> = {
  rm: HiOutlineCube,
  uom: HiOutlineScale,
  sfg: HiOutlinePuzzle,
  location: HiOutlineLocationMarker,
  fg: HiOutlineArchive,
  vendor: HiOutlineTruck,
  customer: HiOutlineUserGroup,
  vertical: HiOutlineOfficeBuilding,
};

export const MASTER_BLURB: Record<MasterKind, string> = {
  rm: 'Purchased items, with stock location, units and base price.',
  uom: 'Units used for buying, stocking and consuming items.',
  sfg: 'Items made in-house and consumed by other items, with their components.',
  location: 'Store, rack and bin positions where stock is kept.',
  fg: 'Items sold to customers, with their bill of materials.',
  vendor: 'Suppliers, their contacts and the raw materials they supply.',
  customer: 'Buyers, their contacts, delivery locations and mapped items.',
  vertical: 'Business verticals with their GST number and document series.',
};
