/** The sources behind the rating. The report numbers them [1], [2], … in the order in which it first uses them. */
export interface Reference { text: string; /** name for a small space */ short: string; url?: string }
export const REFS: Record<string, Reference> = {
  nbi: { short: 'National Bridge Inventory', text: 'U.S. Department of Transportation, Bureau of Transportation Statistics. National Bridge Inventory, National Transportation Atlas Database (public feature service).', url: 'https://doi.org/10.21949/1522152' },
  code: { short: 'FHWA Coding Guide', text: 'Federal Highway Administration (1995). Recording and Coding Guide for the Structure Inventory and Appraisal of the Nation’s Bridges. Report FHWA-PD-96-001.', url: 'https://www.fhwa.dot.gov/bridge/mtguide.pdf' },
  mbe: { short: 'AASHTO Manual for Bridge Evaluation', text: 'AASHTO (2018). The Manual for Bridge Evaluation, 3rd edition, with interim revisions. Part 6A: load and resistance factor rating; part 6B: load factor rating.' },
  lrfd: { short: 'AASHTO LRFD', text: 'AASHTO (2020). LRFD Bridge Design Specifications, 9th edition.' },
  std: { short: 'AASHTO Standard Specifications', text: 'AASHTO (2002). Standard Specifications for Highway Bridges, 17th edition.' },
  caltrans: { short: 'Caltrans BDM 16.4', text: 'California Department of Transportation (2025). Bridge Design Memo 16.4: Material Properties for Existing Structures.', url: 'https://dot.ca.gov/-/media/dot-media/programs/engineering/documents/bridgedesignmemos/16-17/202506bdm1604materialpropertiesforexisitingstructures-a11y.pdf' },
  wis: { short: 'WisDOT Bridge Manual', text: 'Wisconsin Department of Transportation. WisDOT Bridge Manual, chapter 45: Bridge Rating, examples E45-1 to E45-8.', url: 'https://www.wisconsindot.gov/dtsdManuals/strct/manuals/bridge/ch45.pdf' },
  pci: { short: 'PCI Bridge Design Manual', text: 'Precast/Prestressed Concrete Institute. PCI Bridge Design Manual, appendix B: standard sections.' },
  aisc: { short: 'AISC Shapes Database', text: 'American Institute of Steel Construction. AISC Shapes Database, version 16.0.' },
  shear: { short: 'FHWA-HIF-18-061', text: 'Federal Highway Administration (2018). Concrete Bridge Shear Load Rating: Synthesis Report. Publication FHWA-HIF-18-061.', url: 'https://www.fhwa.dot.gov/bridge/loadrating/pubs/hif18061.pdf' },
  kent: { short: 'Scott, Park and Priestley (1982)', text: 'Scott, B. D., Park, R., and Priestley, M. J. N. (1982). Stress–strain behavior of concrete confined by overlapping hoops at low and high strain rates. ACI Journal, 79(1), 13–27.' },
  fiber: { short: 'Spacone et al. (1996)', text: 'Spacone, E., Filippou, F. C., and Taucer, F. F. (1996). Fibre beam–column model for non-linear analysis of R/C frames: Part I. Formulation. Earthquake Engineering & Structural Dynamics, 25(7), 711–725.' },
  nodal: { short: 'Nodal', text: 'Nodal, open-source structural analysis in the browser. Verification results and source code.', url: 'https://github.com/hse95/nodal' },
};
/** Gives each source its number when it is first used. */
export class Citations {
  readonly order: string[] = [];
  /** "[1]", "[1, 3]"; an empty text for none. */
  cite(...keys: (string | undefined)[]): string { const n = keys.flatMap(k => (k ?? '').split('+')).filter(k => !!REFS[k]).map(k => { let i = this.order.indexOf(k); if (i < 0) i = this.order.push(k) - 1; return i + 1; }); return n.length ? `[${[...new Set(n)].sort((a, b) => a - b).join(', ')}]` : ''; }
}
