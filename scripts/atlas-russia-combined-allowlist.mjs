// The two independent reviews overlap calendar years. A combined candidate
// may differ only at the opposite review's exact pinned source indices and
// active years. Each companion test validates every allowed changed row.
export const combinedReviewFlag='--combined-eastern-georgia-kazakh';
const easternGeorgia=new Map([[9799,[1744,1762]],[9989,[1762,1762]],[10014,[1763,1774]],[10150,[1775,1795]],[10439,[1796,1796]],[10467,[1797,1799]],[10523,[1800,1802]]]);
// 9597 is split at 1731; the preceding identical label gets a new revision ID
// for its shorter interval, so it remains explicitly checked at 1721–1730.
const kazakh=new Map([[9597,[1721,1737]],[9720,[1738,1743]],[9794,[1744,1747]],[9842,[1748,1751]],[9889,[1752,1756]],[9908,[1757,1761]],[9968,[1762,1762]],[10001,[1763,1768]],[10055,[1769,1771]],[10109,[1772,1782]],[10250,[1783,1787]],[10282,[1788,1790]],[10324,[1791,1795]],[10430,[1796,1802]],[10602,[1803,1804]],[10649,[1805,1808]],[10795,[1809,1821]],[11100,[1822,1845]],[11440,[1846,1847]]]);
export function isExpectedCompanionRevision(own,index,year,combined){
 if(!combined)return false;
 const rows=own==='georgia'?kazakh:own==='kazakh'?easternGeorgia:null;
 const span=rows?.get(index);
 return !!span&&span[0]<=year&&year<=span[1];
}
