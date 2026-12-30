// Build an immutable, candidate-only annual atlas from the pinned source.
// node scripts/build-lektrus-historical-timeline.mjs SOURCE.geojson OUTPUT_DIR
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import polygonClipping from 'polygon-clipping';
import {capitalInsideCountry} from './atlas-2026-capitals.mjs';
import {haitiChronologyWitness,haitiChronologyCuts,haitiChronologyReview} from './atlas-haiti-chronology.mjs';
import {colombiaChronologyCuts,colombiaChronologyReview} from './atlas-colombia-constitutional-chronology.mjs';
import {cubaChronologyCuts,cubaChronologyReview} from './atlas-cuba-constitutional-chronology.mjs';
import {modernStatusRulesFor,modernStatusAt} from './atlas-modern-political-status.mjs';
import {congoFreeStateCuts,congoFreeStateReview} from './atlas-congo-free-state.mjs';
import {northYemenAuthorityCuts,northYemenAuthorityReview} from './atlas-north-yemen-authority.mjs';
import {albaniaChronologyCuts,albaniaChronologyReview} from './atlas-albania-constitutional-chronology.mjs';
import {tunisiaAuthorityCuts,tunisiaAuthorityReview} from './atlas-tunisia-authority.mjs';
import {burmaAuthorityWitness,burmaAuthorityCuts,burmaAuthorityReview} from './atlas-burma-authority.mjs';
import {nogaiChronologyCuts,nogaiChronologyReview,deriveNogaiSplit} from './atlas-russia-nogai-split.mjs';
import {deriveFortRossReview} from './atlas-russia-fort-ross.mjs';
import {deriveAlaskaCession1867} from './atlas-russia-alaska-1867.mjs';
import {deriveLiaodongReview} from './atlas-russia-liaodong.mjs';
import {siberianChronologyCuts,siberianChronologyReview} from './atlas-russia-siberian-chronology.mjs';
import {crimeanChronologyCuts,crimeanChronologyReview} from './atlas-russia-crimean-chronology.mjs';
import {kazanChronologyCuts,kazanChronologyReview} from './atlas-russia-kazan-chronology.mjs';
import {kalmykChronologyCuts,kalmykChronologyReview} from './atlas-russia-kalmyk-chronology.mjs';
import {easternGeorgiaCuts,easternGeorgiaReview} from './atlas-russia-eastern-georgia.mjs';
import {kazakhChronologyCuts,kazakhChronologyReview} from './atlas-russia-kazakh-chronology.mjs';
import {zanzibarChronologyWitness,zanzibarChronologyCuts,zanzibarChronologyReview} from './atlas-zanzibar-chronology.mjs';
import {referenceAdmissionWarnings} from './audit-lektrus-atlas-annual.mjs';
import {yugoslaviaChronologyCuts,yugoslaviaChronologyReview} from './atlas-yugoslavia-constitutional-chronology.mjs';
import {HISTORY_SCHEMA, HISTORY_FIRST_YEAR, HISTORY_LAST_YEAR, historicalYearOrdinal, historicalYearFromOrdinal, validateHistoricalManifest, validateHistoricalPack} from '../src/lektrusHistoricalTimeline.ts';

export const SOURCE = Object.freeze({name:'Cliopatria', version:'0.2.1', url:'https://raw.githubusercontent.com/Seshat-Global-History-Databank/cliopatria/5f433377139a6eeaeacbdc894b70f8805b72c8b5/cliopatria.geojson.zip', license:'CC BY 4.0'});
export const PINNED_SOURCE_SHA256 = 'fc6f0d1e4cc42f45da83522b3696db6f2cc85ec0d12259a85c89b31347b8fc0a';
const MAX_PACK_GZIP = 2 * 1024 * 1024;
export const sha256 = data => createHash('sha256').update(data).digest('hex');
const identity = (...parts) => sha256(JSON.stringify(parts));
export function componentHash(polygon){
  const canonicalRing=ring=>{
    const points=ring.slice(0,-1).map(p=>JSON.stringify(p));
    let min=points[0];
    for(const p of points)if(p<min)min=p;
    let best;
    for(let i=0;i<points.length;i++)if(points[i]===min)for(const d of [1,-1]){
      const candidate=Array.from({length:points.length},(_,j)=>points[(i+d*j+points.length)%points.length]).join(',');
      if(best===undefined||candidate<best)best=candidate;
    }
    return best;
  };
  return sha256(JSON.stringify([canonicalRing(polygon[0]),polygon.slice(1).map(canonicalRing).sort()]));
}

const MALI_SOURCES = ['https://digitallibrary.un.org/record/620443','https://legal.un.org/ilc/publications/yearbooks/english/ilc_1962_v2.pdf'];
// Raw Cliopatria inserts a separate "Unitary State" entity between two
// records of the same Brazilian Republic Q155. The constitutions expressly
// retained federal organization despite the centralization of actual power.
export const brazilConstitutionWitness=Object.freeze({name:'Unitary State of Brazil',qid:'Q155',predecessor:12670,successor:13012,rows:[
 [12725,1932,1935,'6b9b3570be5a54c1c5dca925da153f07ba06573d3a1116d5641127d4218377f2'],
 [12759,1936,1944,'b39259be3a6ae561fffebd04a9e851a95724e766f2be8cbacf8b56d81ddb40f0'],
 [12967,1945,1945,'8075fdeef88200dd3b3e21b1e70f442a77a68d1c4668fb2f9737dd1e15b9f844']
]});
function isBrazilConstitutionWitness(base){return base.role==='polity'&&base.sourceName===brazilConstitutionWitness.name&&base.sourceWikidata===brazilConstitutionWitness.qid&&brazilConstitutionWitness.rows.some(([i,start,end,geometry])=>base.sourceIndex===i&&base.sourceFrom===start&&base.sourceTo===end&&base.geometryId===geometry);}
export function brazilAuthorityAt(base,from,to){
 if(!isBrazilConstitutionWitness(base)||from<base.sourceFrom||to>base.sourceTo||from>to)return null;
 const provisional='https://www2.camara.leg.br/legin/fed/decret/1930-1939/decreto-19398-11-novembro-1930-517605-publicacaooriginal-1-pe.html';
 const constitution34='https://www.planalto.gov.br/ccivil_03/constituicao/constituicao34.htm';
 const constitution37='https://www.planalto.gov.br/ccivil_03/constituicao/constituicao37.htm';
 const result=(name,nameRu,reason,reasonRu,sources)=>({name,nameRu,nameStatus:'reviewed',entityId:identity('source-polity','Brazilian Republic','Q155'),review:{reason,reasonRu,sources}});
 if(from>=1932&&to<=1933)return result('United States of Brazil (Vargas Provisional Government)','Соединённые Штаты Бразилии (Временное правительство Варгаса)',
  'Decree 19,398 of 11 November 1930 instituted the Provisional Government of the Republic of the United States of Brazil. It concentrated executive and legislative powers, dissolved legislatures and assigned federal interveners to the states. This exceptional centralized government did not establish a separate new Brazilian state. The original source outline remains a candidate.',
  'Декрет 19 398 от 11 ноября 1930 г. учредил Временное правительство Республики Соединённых Штатов Бразилии. Оно сосредоточило исполнительные и законодательные полномочия, распустило законодательные собрания и назначало федеральных интервенторов в штатах. Этот чрезвычайный централизованный режим не образовал отдельного нового бразильского государства. Исходный контур остаётся кандидатом.',[provisional]);
 if(from===1934&&to===1934)return result('United States of Brazil (federal constitution from 16 July)','Соединённые Штаты Бразилии (федеративная конституция с 16 июля)',
  'At its promulgation on 16 July 1934, Article 1 of the constitution expressly maintained the federal republic constituted by the union of states and territories. The annual label dates the end of the earlier provisional regime; it does not assert the constitutional status throughout the entire year or certify territorial boundaries.',
  'Статья 1 Конституции, обнародованной 16 июля 1934 г., прямо сохраняла федеративную республику, образованную союзом штатов и территорий. Годовая подпись датирует окончание прежнего временного режима; она не утверждает действие Конституции весь год или проверенность границ.',[constitution34,provisional]);
 if(from>=1935&&to<=1936)return result('United States of Brazil (federal republic)','Соединённые Штаты Бразилии (федеративная республика)',
  'The 1934 constitution formally defined Brazil as a federal republic, not a unitary state. This constitutional description does not certify the actual scope of state autonomy, emergency powers, or the territorial outline.',
  'Конституция 1934 г. формально определяла Бразилию как федеративную республику, а не унитарное государство. Конституционная характеристика не удостоверяет фактическую самостоятельность штатов, чрезвычайные полномочия или исходный контур.',[constitution34]);
 if(from===1937&&to===1937)return result('United States of Brazil (Estado Novo from 10 November; formally federal)','Соединённые Штаты Бразилии (Estado Novo с 10 ноября; формально федерация)',
  'The constitution decreed on 10 November 1937 retained federal organization in Article 3 while Article 178 dissolved legislative bodies and Article 180 gave the president broad lawmaking powers. The annual label dates the authoritarian transition; legal form and actual centralization are distinct. No frontier is inferred from this change.',
  'Конституция, установленная 10 ноября 1937 г., сохраняла федеральное устройство в статье 3, но статья 178 распускала законодательные органы, а статья 180 наделяла президента широкими законодательными полномочиями. Подпись датирует авторитарный переход; формальное устройство и фактическая централизация различаются. Смена режима не определяет границы.',[constitution37,constitution34]);
 if(from>=1938&&to<=1944)return result('United States of Brazil (Estado Novo; formally federal)','Соединённые Штаты Бразилии (Estado Novo; формально федерация)',
  'Under the authoritarian Estado Novo, the promulgated 1937 constitution retained a formally federal state in Article 3 despite the centralization of power in Articles 178–180. The same Brazilian Republic continues; this political description does not assert actual democratic government or independently verified borders.',
  'При авторитарном Estado Novo обнародованная Конституция 1937 г. сохраняла формально федеративное государство в статье 3, несмотря на централизацию власти по статьям 178–180. Продолжается та же Бразильская республика; характеристика не означает фактической демократии или независимо проверенных границ.',[constitution37]);
 if(from===1945&&to===1945)return result('United States of Brazil (end of Estado Novo on 29 October)','Соединённые Штаты Бразилии (конец Estado Novo 29 октября)',
  'Vargas was removed on 29 October 1945. Constitutional Law 13, signed by José Linhares on 12 November, provided for a constituent assembly elected on 2 December. The 1946 constitution followed; the annual label records transition in government, not the creation of a new country or the 1946 constitutional regime throughout 1945.',
  'Варгас был отстранён 29 октября 1945 г. Конституционный закон 13, подписанный Жозе Линьярисом 12 ноября, предусматривал учредительное собрание из избранных 2 декабря представителей. Новая Конституция последовала в 1946 г.; годовая подпись отмечает смену управления, а не создание другой страны или действие Конституции 1946 г. весь 1945 г.',[
   'https://www2.camara.leg.br/a-camara/conheca/historia/historia/a4republica.html','https://www2.camara.leg.br/legin/fed/leicon/1940-1949/leiconstitucional-13-12-novembro-1945-364994-publicacaooriginal-1-pe.html','https://planalto.gov.br/ccivil_03/constituicao/constituicao46.htm'
  ]);
 return null;
}
const INDONESIA_SOURCE = 'https://peacekeeping.un.org/sites/default/files/past/unsfbackgr.html';
const ZIMBABWE_SOURCE = 'https://legal.un.org/repertory/art73/english/rep_supp6_vol5_art73.pdf';
// Exact pinned political-attribution review. Do not equate imported drawable
// territories with international recognition, or erase the uncovered sliver
// in the 1967–1968 British-source overlap. No geometry change is made here.
export const rhodesiaAuthorityWitness=Object.freeze([
 {index:13289,name:'Rhodesia',qid:'Q217169',from:1967,to:1975,geometryId:'e8530a9414563ae9d5ca62107e64e1f289013e962c07a634dc825f29a90f4f98'},
 {index:13379,name:'Rhodesia',qid:'Q217169',from:1976,to:1978,geometryId:'dbc0ea931d77591f581ff7b48814ff42d28851d9451163cfab4791bacd16bb56'},
 {index:13405,name:'Zimbabwe Rhodesia',qid:'Q890120',from:1979,to:1982,geometryId:'dbc0ea931d77591f581ff7b48814ff42d28851d9451163cfab4791bacd16bb56'}
]);
function isRhodesiaAuthorityWitness(base){return base.role==='polity'&&rhodesiaAuthorityWitness.some(w=>base.sourceIndex===w.index&&base.sourceName===w.name&&base.sourceWikidata===w.qid&&base.sourceFrom===w.from&&base.sourceTo===w.to&&base.geometryId===w.geometryId);}
export function rhodesiaAuthorityAt(base,from,to){
 if(!isRhodesiaAuthorityWitness(base)||from<base.sourceFrom||to>base.sourceTo||from>to)return null;
 const noRecognition=['https://digitallibrary.un.org/record/90483?ln=en&v=pdf','https://digitallibrary.un.org/record/90484'];
 const republic='https://digitallibrary.un.org/record/90779';
 const result=(name,nameRu,reason,reasonRu,sources)=>({name,nameRu,nameStatus:'reviewed',review:{reason,reasonRu,sources}});
 if(from>=1967&&to<=1969)return result('Southern Rhodesia (unrecognized unilateral-independence regime)','Южная Родезия (непризнанный режим односторонней независимости)',
  'Security Council resolutions 216 and 217 (November 1965) called for non-recognition of the minority regime that unilaterally declared independence. This separate outline denotes actual administration rather than internationally recognized sovereignty. The almost coincident British-source outline in 1967–1968 is retained as a distinct unverified source record; this review does not reconcile the overlap or reconstruct the missing 1965–1966 regime outline.',
  'Резолюции СБ ООН 216 и 217 (ноябрь 1965 г.) призвали не признавать режим меньшинства, односторонне провозгласивший независимость. Отдельный контур обозначает фактическую администрацию, а не международно признанный суверенитет. Почти совпадающий британский контур 1967–1968 гг. оставлен как отдельная непроверенная исходная запись; пересечение не устраняется и отдельный контур режима за 1965–1966 гг. не реконструируется.',noRecognition);
 if(from===1970&&to===1970)return result('Rhodesia (proclamation of an unrecognized republic in March)','Родезия (провозглашение непризнанной республики в марте)',
  'The regime proclaimed a republic in March 1970. Security Council resolution 277 of 18 March reiterated non-recognition and measures against the regime; the annual label dates the change of political form, not full-year republican rule or a new recognized state.',
  'Режим провозгласил республику в марте 1970 г. Резолюция СБ ООН 277 от 18 марта подтвердила непризнание и меры против режима; годовая подпись датирует смену политической формы, а не утверждает существование республики весь год или появление признанного государства.',[...noRecognition,republic]);
 if(from>=1971&&to<=1978)return result('Rhodesia (unrecognized republic)','Родезия (непризнанная республика)',
  'After the 1970 proclamation, Southern Rhodesia remained under the unrecognized republican regime. The separate source territory depicts that political situation, not recognition or verified civil-war control; the original geometry is preserved.',
  'После провозглашения республики в 1970 г. Южная Родезия оставалась под властью непризнанного республиканского режима. Отдельный исходный контур обозначает это политическое положение, а не признание или проверенные пределы власти в ходе войны; исходная геометрия сохранена.',[...noRecognition,republic]);
 if(base.sourceIndex===13405&&from===1979&&to===1979)return result('Southern Rhodesia (Zimbabwe Rhodesia; British administration from 12 December)','Южная Родезия (Зимбабве-Родезия; с 12 декабря британское управление)',
  'The 1979 internal settlement and Zimbabwe Rhodesia did not constitute internationally accepted independence; Security Council resolution 448 rejected the April elections. The letter S/13688 of 12 December records the British governor assuming legislative and executive authority that day; resolution 460 of 21 December noted the United Kingdom’s resumption of administering responsibility. Independence as Zimbabwe followed on 18 April 1980 under the Independence Order. This is a dated transition, not British effective rule throughout 1979 or a new surveyed boundary.',
  'Внутреннее урегулирование 1979 г. и Зимбабве-Родезия не означали международно признанной независимости; резолюция СБ ООН 448 не признала апрельские выборы. Письмо S/13688 от 12 декабря фиксирует вступление британского губернатора в законодательные и исполнительные полномочия в этот день; резолюция 460 от 21 декабря отметила возобновление ответственности Великобритании за управление. Независимость Зимбабве наступила 18 апреля 1980 г. по акту о независимости. Это датированный переход, а не британское фактическое управление весь 1979 г. или новая съёмка границы.',[
   'https://digitallibrary.un.org/record/2282?ln=ru','https://digitallibrary.un.org/record/10451/files/S_13688-EN.pdf#page=1','https://digitallibrary.un.org/record/10494','https://www.legislation.gov.uk/uksi/1980/394/article/2/made'
  ]);
 return null;
}
// Preserve the already-established 1979/1980 split in the production builder.
// This helper applies only the 1979 attribution and cannot alter 1980–1982.
export function rhodesia1979Editorial(base){const transition={...base,to:1979};const review=rhodesiaAuthorityAt(transition,1979,1979);return {...transition,...(review??{})};}

const DELHI_SOURCES=['https://ignca.gov.in/Asi_data/44707.pdf','https://www.metmuseum.org/de/toah/ht/08/ssa'];
const ZHOU_SOURCE='https://www.metmuseum.org/zh/toah/ht/04/eac.html';
const CHINA_GROUP_SOURCE='https://github.com/Seshat-Global-History-Databank/cliopatria/tree/5f433377139a6eeaeacbdc894b70f8805b72c8b5';
const chinaGroupTransition=new Set([155,172,175,176,177,178,261,273]);
const UK_SOURCE='https://commonslibrary.parliament.uk/research-briefings/cbp-10649/';
const UK_DEPENDENCIES='https://www.gov.uk/government/publications/crown-dependencies-jersey-guernsey-and-the-isle-of-man';
const COMMONWEALTH='https://thecommonwealth.org/our-member-countries';
const DUTCH_SOURCE='https://www.government.nl/themes/government-and-democracy/caribbean-parts-of-the-kingdom';
const DUTCH_TRANSITIONS='https://treaties.un.org/pages/historicalinfo.aspx';
const ANTILLES_MAP_1989='https://www.loc.gov/item/2005631608/';
const SAINT_MARTIN_BORDER='https://verdragenbank.overheid.nl/en/Treaty/Details/013951';
const KALMAR_LABEL='Kalmar Union (dynastic union of distinct kingdoms)';
const KALMAR_SOURCE='https://cas.au.dk/en/danish-history/modules/module-3-the-late-middle-ages-1340-1523/4-from-mortgaged-kingdom-to-regional-great-power';
const SURINAME_SOURCE='https://www.un.org/dppa/decolonization/en/history/former-trust-and-nsgts';
const PORTUGAL_SOURCE='https://www.parlamento.pt/Parlamento/Paginas/EstadoNovo.aspx';
const PORTUGAL_CONSTITUTION='https://www.parlamento.pt/Legislacao/Paginas/ConstituicaorepublicaPortuguesa.aspx';
const MACAO_SOURCE='https://bo.dsaj.gov.mo/BO/ii/2002/23/aviso42.asp';
const CABINDA_SOURCE='https://digitallibrary.un.org/record/855865/files/A_10040-EN.pdf';
const COUNTRY_NAMES='https://www.gov.uk/government/publications/country-names/timeline-of-country-name-changes-in-hmg-use-1919-to-present';
const UNION_1707='https://www.parliament.uk/globalassets/documents/heritage/articlesofunion.pdf';
const BLOIS_CHAMPAGNE='https://sigilla.irht.cnrs.fr/59645';
const MAINE_FULK='https://fasg.org/projects/henryproject/data/fulk0005.htm';
const NORMANDY_GEOFFREY='https://theses.gla.ac.uk/3052/1/2011DuttonPhD.pdf';
const SONG_REUNIFICATION='https://assets.cambridge.org/97805218/12481/excerpt/9780521812481_excerpt.pdf';
const SONG_CHRONOLOGY='https://pages.ucsd.edu/~dkjordan/chin/chinahistory/dyn15-u.html';
const DENIA_HISTORY='https://digibug.ugr.es/bitstream/handle/10481/88108/Tawaif_PDF.pdf?isAllowed=y&sequence=4';
const MALLORCA_HISTORY='https://conservancy.umn.edu/bitstreams/994f9abb-c044-48ff-9f9b-fd84aa1cf8be/download';
const TAIFA_HISTORY='https://ifc.dpz.es/webs/atlash/indice_epocas/islamica/27.htm';
const BLOIS_UNION='Counties of Blois and Champagne (same ruler)';
const BRITISH_SUPPLEMENT='British colonial possessions (supplemental source record)';
const MALLORCA_TAIFA='Taifa of Mallorca';
const INDIA_OCCUPATION='https://www.loc.gov/resource/gdc.a22000934/?sp=2&st=list';
const INDIA_HISTORY='https://puducherry-dt.gov.in/history/';
const INDIA_RESTITUTION='https://library.bjp.org/jspui/bitstream/123456789/1945/1/The-Imperial-Gazetteer-Of-India-Vol-12%20%28Eineme%20to%20Gwalior%29.pdf';
const REUNION_RESTITUTION='https://www.portail-esclavage-reunion.fr/documentaires/la-traite-des-esclaves/la-traite-illegale-2/la-traite-illegale/';
const REUNION_HISTORY='https://www.departement974.fr/actualite/presentation-de-linstitution-histoire-departement-de-reunion';
const JULY_CHARTER='https://www.elysee.fr/la-presidence/la-charte-constitutionnelle-du-14-aout-1830';
const SECOND_REPUBLIC_CHARTER='https://www.elysee.fr/la-presidence/la-constitution-du-4-novembre-1848';
const SALONA_HISTORY='https://www.ime.gr/chronos/projects/fragokratia/en/webpages/salona_gen.html';
const SALONA_MUSEUM='https://delphi.culture.gr/phocis/';
const DUTCH_HOLLAND='https://www.rijksmuseum.nl/en/collection/object/Grootkruis-van-de-Orde-van-de-Unie-behoord-hebbend-aan-IJA-Gogel--3fb25da543f1f15b4fbff75c4640bc01';
const DUTCH_JAVA='https://www.rijksmuseum.nl/en/collection/publication/The-British-in-Java-1811-1816-a-Javanese-account-a-text-edition-English-synopsis-and-commentary-on-British-Library-additional-manuscript-12330-Babad-Bedhah-ing-Ngayogyakarta--eab08913130797b8ae5c29a1142b9b29';
const DUTCH_1940='https://www.annefrank.org/en/anne-frank/go-in-depth/german-invasion-netherlands/';
const DUTCH_GUYANA='https://ntg.gov.gy/monument/fort-kyk-over-al/';
const DUTCH_HUDSON='https://www.loc.gov/loc/lcib/93/9321/chart.html';
const DUTCH_BRAZIL='https://bndigital.bn.gov.br/dossies/historias-da-nova-holanda/';
const DUTCH_BRAZIL_CAPITULATION='https://funag.gov.br/loja/download/975-Obras_do_Barao_do_Rio_Branco_VI_Efemerides_Brasileiras.pdf';
const NEW_NETHERLAND_TRANSFER='https://www.loc.gov/item/2021666724/';
const DUTCH_WIC='https://www.rijksmuseum.nl/en/collection/node/The-Dutch-West-India-Company-WIC--6ce37825be4846f6bb3e683aea272840';
const DUTCH_CURACAO='https://nationaalarchief.cw/educatie/educatiemappen/';
const DUTCH_ARUBA='https://www.gobierno.aw/nl/historie-van-het-koninkrijk-en-aruba';
const DUTCH_BONAIRE='https://canoncuracao.cw/47-de-andere-eilanden-van-de-nederlandse-antillen/';
const SAINT_MARTIN_PARTITION='https://www.senat.fr/leg/pjl25-437.pdf';
const TOBAGO_HISTORY='https://visittobago.gov.tt/local-culture-people-heritage/history-culture/historical-timeline';
const ITALIAN_AUTONOMY='https://www.treccani.it/machiavelli/saggi_e_approfondimenti/saggi/equilibri-politico-diplomatici-anni-Machiavelli.html';
const FRENCH_INDIA_GROUPS=[10304,10339,10384,10416,10448,10512,10530,10600,10646,10683,10713,10786,10826,10866,10915];
const DUTCH_HOLLAND_GROUPS=[10639,10738,10747];
const DUTCH_HOLLAND_METRO=[10591,10735,10748];
const DUTCH_HOLLAND_COLONIES=[10631,10767];
// Full-year map convention, from the documented annexation year; the
// transition within that year is noted, never presented as a day-level map.
export const songAnnexations=[[3929,3909,963],[3921,3909,965],[3949,3956,971],[3951,3956,975],[3932,3956,978],[3962,3956,979]];
const SONG_ENDS={'Later Zhou':960,Jingnan:963,'Later Shu':965,'Southern Han':971,'Southern Tang':975,Wuyue:978,'Northern Han':979};
// Pinned component indices, checked against the source coordinates and the
// dated historical transition. Apply from the first complete calendar year
// or the transition year if the independent state is already present.
// Where the independent record starts late, this exposes a gap rather than
// continuing to draw the former administering power over it.
const GERMANY_OCCUPATION='https://www.bundesregierung.de/breg-de/schwerpunkte/deutsche-einheit/die-vier-maechte-in-deutschland-von-1945-bis-1990-480498';
const JAPAN_OCCUPATION='https://history.state.gov/countries/japan';
const RYUKYU='https://www.mofa.go.jp/policy/other/bluebook/1985/1985-3-3.htm';
const COMOROS='https://digitallibrary.un.org/record/441662/files/E_1990_6_Add.27-EN.pdf';
const componentExclusions=[
 // The Venetian record conflates direct rule with independent or tributary island lordships.
 [7944,21,1540,[13,14,17],'The 1540 settlement left Andros and Kythnos with tributary Latin lords and placed Ios under direct Ottoman administration. None of these components then represents direct Venetian territory; Ottoman suzerainty must not be confused with direct administration.','По итогам войны 1537–1540 годов Андрос и Китнос оставались у латинских владетелей — данников султана, Иос перешёл под непосредственное османское управление. Эти контуры больше не представляют прямую власть Венеции; османский сюзеренитет не равнозначен прямому управлению.','https://cycladiccastles.gr/en/timeline/'],
 [7944,21,1540,[19],'Skyros was conquered by Barbarossa in 1538. Exclude the Venetian component once the overlapping successor source record appears; the exact form of Ottoman and local administration still requires review.','Скирос был завоёван Барбароссой в 1538 году. Венецианский контур исключён с появления совпадающей записи преемника; форма местного и османского управления требует проверки.','https://digital.library.adelaide.edu.au/server/api/core/bitstreams/ae98e5c1-9448-404a-acd1-6b6f5ef1aeb7/content'],
 [7187,7,1440,[3],'The Athonite monasteries submitted to Ottoman rule in 1424. Their institutional autonomy did not constitute continued Byzantine territorial sovereignty. The source coverage of the successor is unverified.','Афонские монастыри признали османскую власть в 1424 году. Их автономия не означает сохранения византийского территориального суверенитета. Контур преемника требует проверки.','https://www.elpenor.org/athos/en/e21811.asp'],
 // Bounded exclusions use an optional inclusive end year (slot 7).
 [10461,2,1803,[0],'The Cape returned to Batavian administration in 1803 and was retaken by Britain in 1806; retain the original Cape component before and after this interval.','Капская колония вернулась под управление Батавской республики в 1803 году; британская власть восстановлена в 1806 году. Исходный капский контур сохранён до и после этого интервала.','https://sahistory.org.za/article/batavian-republic-1803-1806',1805],
 [9410,38,1709,[0,1,2,3,4,5,6,7,8,9,10,11,12,13,15,16,17,18,19,20,21,22,23,25,26,30,31,32,33,34,35,36,37],'After the 1707 union, these 33 exact components are already represented by the contemporary British colonial source record 9518. Keep the five unmatched components as an unverified supplemental footprint.','После унии 1707 года эти 33 точных контура уже представлены британской колониальной записью 9518 того же периода. Пять несовпадающих компонентов сохранены как непроверенный дополнительный контур.','https://www.parliament.uk/about/living-heritage/evolutionofparliament/legislativescrutiny/act-of-union-1707/'],
 [9553,2,1718,[1],'The Bombay component is duplicated by contemporary British colonial source records in 1718–1740. Preserve the unmatched Madras component and restore the original selection after the overlap interval.','Контур Бомбея дублируется британскими колониальными записями 1718–1740 годов. Несовпадающий контур Мадраса сохранён; после интервала совпадения восстанавливается исходный выбор.','https://www.parliament.uk/about/living-heritage/evolutionofparliament/legislativescrutiny/act-of-union-1707/',1740],
 [12069,22,1895,[11,12,13,15],'Makira, Guadalcanal, Malaita and New Georgia were included in the 1893 British protectorate; exclude their duplicated German source components only once the equivalent British record exists. The northern islands require separate review.','Макира, Гуадалканал, Малаита и Нью-Джорджия вошли в британский протекторат в 1893 году; их дублирующие немецкие контуры исключены с появления соответствующей британской записи. Северные острова требуют отдельной проверки.','https://press-files.anu.edu.au/downloads/press/p298111/html/ch06.xhtml?page=13&referer='],
 [1986,4,579,[2,3],'Aksumite domination in Yemen ended in the Persian interventions of the 570s; exclude the duplicated Arabian components after the latest proposed date of Sayf’s death in the source chronology. The surviving Himyarite record is not proof of independence from Persia.','Владычество Аксума в Йемене прекратилось после персидских интервенций 570-х годов; исключены дублирующие аравийские контуры после переходного периода. Сохранившаяся химьяритская запись не доказывает независимость от Персии.','https://www.iranicaonline.org/articles/abna-term/'],
 [7187,7,1454,[2,4],'Imbros and Thasos belonged to the Gattilusio lordships, not the Constantinopolitan empire after its fall in 1453. Subsequent changes of island administration and source gaps remain unverified.','Имброс и Тасос находились во владениях Гаттилузио, а не Константинопольской империи после её падения в 1453 году. Последующие переходы власти и пробелы источника остаются открытыми.','https://pandektis.ekt.gr/pandektis/handle/10442/163629'],
 [13241,16,1969,[8,9],'Equatorial Guinea became independent in 1968; exclude Río Muni and Bioko from the following full years.','Экваториальная Гвинея получила независимость в 1968 году; в последующие полные годы исключены Рио-Муни и Биоко.',SURINAME_SOURCE],
 [13241,16,1970,[10],'Spain transferred Ifni to Morocco in 1969.','Испания передала Ифни Марокко в 1969 году.','https://digitallibrary.un.org/record/843644/files/A_7753-EN.pdf'],
 [13262,44,1967,[21,23],'Guyana and Barbados became independent in 1966.','Гайана и Барбадос получили независимость в 1966 году.',SURINAME_SOURCE],
 [13232,13,1963,[7],'Tanganyika became independent in 1961; the Mafia Island component is present in the reconstructed same-year Tanganyika record from 1963.','Танганьика получила независимость в 1961 году; с 1963 года контур острова Мафия сохранён в записи Танганьики того же года.','https://www.un.org/en/about-us/member-states/tanzania'],
 [13232,13,1964,[8,9],'Zanzibar became independent in 1963; its union with Tanganyika formed Tanzania in 1964. Retain the equivalent island contours in the successor source record.','Занзибар получил независимость в 1963 году; в 1964 объединился с Танганьикой в Танзанию. Островные контуры сохранены у преемника.','https://www.un.org/en/about-us/member-states/tanzania'],
 [13232,13,1967,[0,3,4,5,6],'Lesotho, Malawi and The Gambia were independent by 1966; their separate island or territorial components are present in successor records.','К 1966 году Лесото, Малави и Гамбия получили независимость; отдельные контуры имеются в записях преемников.',SURINAME_SOURCE],
 [13209,3,1961,[2],'Syria left the United Arab Republic on 28 September 1961; the independent Syrian record is present from that year.','28 сентября 1961 года Сирия вышла из ОАР; отдельная сирийская запись присутствует с этого года.','https://history.state.gov/countries/syria'],
 [12920,2,1958,[0],'The Gold Coast became independent as Ghana in 1957. The second component is the Nigerian colony, not Ghana.','Золотой Берег получил независимость как Гана в 1957 году. Второй контур относится к колониальной Нигерии, а не к Гане.',SURINAME_SOURCE],
 [11752,7,1918,[6],'Iceland became a separate sovereign kingdom on 1 December 1918.','1 декабря 1918 года Исландия стала отдельным суверенным королевством.','https://www.government.is/library/01-Ministries/Ministry-for-Foreign-Affairs/PDF-skjol/Diplomatic-Handbook/Diplomatic%20Handbook%20WEB_09-2-22.pdf'],
 [11633,17,1865,[9,10,11,12,13],'The Ionian Islands were ceded to Greece by the 1864 treaty.','По договору 1864 года Ионические острова переданы Греции.','https://api.parliament.uk/historic-hansard/commons/1902/dec/11/british-cemeteries-in-the-ionian-states'],
 [10558,12,1803,[6],'British rule of Minorca ended in 1802.','Британское управление Меноркой завершилось в 1802 году.','https://www.push.gov.uk/wp-content/uploads/2018/05/Portsmouth-Harbour-Hinterland-project-2016.pdf'],
 [10007,15,1764,[7],'France ceded mainland North American possessions by the 1763 peace.','По миру 1763 года Франция уступила континентальные североамериканские владения.','https://history.state.gov/milestones/1750-1775/treaty-of-paris'],
 [10007,15,1769,[3,4,5,6],'France ceded Louisiana to Spain in the 1762–1763 settlements; Spanish administration was established by 1769.','Франция уступила Луизиану Испании по соглашениям 1762–1763 годов; к 1769 году установилось испанское управление.','https://www.loc.gov/collections/louisiana-european-explorations-and-the-louisiana-purchase/articles-and-essays/louisiana-as-a-spanish-colony/'],
 [10192,16,1780,[7],'The mainland North American source component is stale after the 1763 cessions.','Континентальный североамериканский контур устарел после уступок 1763 года.','https://history.state.gov/milestones/1750-1775/treaty-of-paris'],
 [10246,14,1783,[6],'The mainland North American source component is stale after the 1763 cessions.','Континентальный североамериканский контур устарел после уступок 1763 года.','https://history.state.gov/milestones/1750-1775/treaty-of-paris'],
 [10325,2,1791,[0],'The mainland North American source component is stale after the 1763 cessions. Saint-Pierre and Miquelon remains.','Континентальный североамериканский контур устарел после уступок 1763 года. Сохранён Сен-Пьер и Микелон.','https://history.state.gov/milestones/1750-1775/treaty-of-paris'],
 [7180,7,1451,[2],'Normandy was recovered by France in 1450.','Франция вернула Нормандию в 1450 году.','https://assets.cambridge.org/97805217/13894/frontmatter/9780521713894_frontmatter.pdf'],
 [7180,7,1452,[0],'Bayonne was recovered by France in 1451.','Франция вернула Байонну в 1451 году.','https://assets.cambridge.org/97805217/13894/frontmatter/9780521713894_frontmatter.pdf'],
 [7180,7,1454,[1],'The Hundred Years War ended in 1453 with the loss of Gascony; the Calais component remains.','Столетняя война закончилась в 1453 году потерей Гаскони; контур Кале сохранён.','https://www.english-heritage.org.uk/learn/story-of-england/medieval/war/'],
 [7268,14,1457,[1],'Gattilusio control of Lemnos ended in 1456; Venetian and Ottoman control alternated until 1479.','Власть Гаттилузио на Лемносе закончилась в 1456 году; до 1479 года остров переходил между венецианцами и османами.','https://www.myrina-castle.gr/en/historical-information/period-alternating-rule-1453-1479-gattilusi-venetians-ottomans'],
 [7187,7,1454,[1],'Lemnos was held by the Gattilusio from 1453, not the defunct Constantinopolitan empire.','С 1453 года Лемнос находился под властью Гаттилузио, а не прекратившей существование константинопольской империи.','https://www.myrina-castle.gr/en/historical-information/period-alternating-rule-1453-1479-gattilusi-venetians-ottomans'],
 [11215,8,1830,[0,7],'Crete was excluded from the Greek state under the 1832 settlement; the disconnected component near Heidelberg is also outside Greece.','Крит не вошёл в состав греческого государства по соглашению 1832 года; отдельный контур у Гейдельберга также не относится к Греции.','https://www.crete1821.gr/en/section/i-kriti-m%CE%B5ta-tin-%CE%B5panastasi'],
 [11275,8,1834,[7],'The disconnected component near Heidelberg is outside the Greek territory established in 1832.','Отдельный контур у Гейдельберга находится за пределами греческой территории, установленной в 1832 году.','https://200years.mfa.gr/international-treaties/'],
 [13161,18,1961,[13],'The Anglo-Kuwaiti protection agreement was terminated on 19 June 1961; Kuwait was no longer a British protectorate.','19 июня 1961 года прекращён договор о британском покровительстве Кувейту.','https://treaties.un.org/doc/publication/unts/volume%20399/v399.pdf'],
 [11140,43,1826,[1],'The Treaty of Tantauco of 19 January 1826 incorporated Chiloé into Chile.','По договору в Тантауко от 19 января 1826 года архипелаг Чилоэ вошёл в состав Чили.','https://www.archivonacional.gob.cl/noticias/archivos-para-comprender-el-bicentenario-de-chiloe-y-el-fin-del-dominio-espanol-en-chile'],
 [11140,43,1828,[2],'The Río de la Plata declared independence of Spain in 1816; the identical Río Negro coastal polygon is already present in contemporary Río de la Plata and Argentine Confederation records from 1828.','Независимость от Испании провозглашена в 1816 году; с 1828 года совпадающий прибрежный контур Рио-Негро уже присутствует в записях Рио-де-ла-Платы и Аргентинской конфедерации.','https://www.argentina.gob.ar/noticias/9-de-julio-de-1816-declaracion-de-la-independencia-de-la-argentina'],
 [11140,43,1826,[3],'Bolivia declared independence on 6 August 1825; the source component near La Paz is not Spanish territory in subsequent full years.','Боливия провозгласила независимость 6 августа 1825 года; контур в районе Ла-Паса не относится к Испании в последующие полные годы.','https://www.ine.gob.bo/index.php/bolivia/aspectos-historicos/'],
 [11074,3,1824,[2],'The 1824 separation of Johore and Riau-Lingga places the Natuna Islands in the latter sphere; the exact source component is retained in the Riau-Lingga record.','После разделения Джохора и Риау-Лингга в 1824 году острова Натуна относились к Риау-Лингга; совпадающий контур сохранён в записи последнего султаната.','https://www.durham.ac.uk/media/durham-university/research-/research-centres/ibru-centre-for-borders-research/maps-and-databases/publications-database/Maritime-Briefings-%28Vol.-1-no.-1%29.pdf'],
 [9578,7,1721,[0,1,2,6],'The 1720 Treaty of The Hague reversed the Spanish gains and transferred Sicily to Austria and Sardinia to Savoy.','Гаагский договор 1720 года отменил испанские завоевания: Сицилия перешла Австрии, Сардиния — Савойе.','https://art.torvergata.it/bitstream/2108/230502/448584/historical_hd78_2019.pdf'],
 [9047,2,1665,[0],'Cape Coast Castle passed to English control in 1664; the remaining Danish component near Accra is retained.','В 1664 году Кейп-Кост перешёл под английское управление; датский контур у Аккры сохранён.','https://snr.org.uk/maritime-art/cape-coast-castle-west-africa/'],
 [9089,11,1665,[0],'Cape Coast Castle passed to English control in 1664.','В 1664 году Кейп-Кост перешёл под английское управление.','https://snr.org.uk/maritime-art/cape-coast-castle-west-africa/'],
 [8238,6,1567,[0],'Ottoman conquest ended Genoese control of Chios in 1566.','Османское завоевание Хиоса в 1566 году положило конец генуэзскому управлению островом.','https://kampos.chios.gov.gr/history/'],
 [7268,14,1476,[9,10,11,12,13],'Ottoman conquest ended Genoese Black Sea colonial control in 1475; remove the Caffa, Cembalo, Kerch, Taman and Tana components.','Османское завоевание 1475 года положило конец генуэзским черноморским владениям; исключены контуры Каффы, Чембало, Керчи, Тамани и Таны.','https://whc.unesco.org/en/tentativelists/5575'],
 [7268,14,1463,[8],'Gattilusio rule of Lesbos ended with the Ottoman conquest in 1462.','Власть генуэзского рода Гаттилузио на Лесбосе завершилась османским завоеванием в 1462 году.','https://pandektis.ekt.gr/pandektis/handle/10442/163629'],
 [7187,7,1454,[6],'Constantinople fell to the Ottoman Empire on 29 May 1453.','Константинополь был завоёван Османской империей 29 мая 1453 года.','https://assets.cambridge.org/97811084/98180/excerpt/9781108498180_excerpt.pdf'],
 [7187,7,1461,[0],'The Ottoman conquest of the Byzantine Despotate of the Morea was completed in 1460.','Османское завоевание византийского Морейского деспотата завершилось в 1460 году.','https://student.cc.uoc.gr/uploadFiles/177-%CE%92%CE%A5%CE%96%CE%A1%CE%91%CE%A6%CE%97%CE%9A%CE%97%CE%9C%CE%95%CE%9B%CE%95%CE%A4%CE%97%CE%9C%CE%91%CE%A4%CE%91%20/Laiou._Political-historical_survey._pages_from_OHBS._ss._280-294.pdf'],
 [6377,4,1362,[1],'Valdemar IV of Denmark conquered Gotland in 1361.','В 1361 году датский король Вальдемар IV завоевал Готланд.','https://onlinelibrary.wiley.com/doi/abs/10.1002/9781444338232.wbeow241'],
 [6377,4,1344,[3],'The Norse settlements of Greenland belonged to the Norwegian crown since 1261, not to Sweden; a personal union does not make them Swedish possessions.','С 1261 года скандинавские поселения Гренландии принадлежали норвежской короне; личная уния не превращала их в шведские владения.','https://natmus.dk/organisation/forskning-og-kulturarv/nyere-tid-og-verdens-kulturer/etnografisk-samling/arktisk-forskning/prehistory-of-greenland/norse/'],
 [5267,10,1210,[0,1,2,3,4,5,6,7],'The Latin conquests following 1204 fragmented Byzantine rule; the eight identical Aegean and Ionian components are retained in the contemporary Archipelago, Venetian and Latin Empire records.','После завоеваний 1204 года византийская власть распалась; восемь совпадающих эгейских и ионических контуров сохранены в современных им записях Герцогства Архипелага, Венеции и Латинской империи.','https://assets.cambridge.org/97805218/71815/excerpt/9780521871815_excerpt.pdf'],
 [833,6,-188,[1,3,4],'The peace imposed on Philip V after Cynoscephalae required withdrawal from his Greek cities in Asia. From 188 BCE the three identical island components are mapped under Rhodes or Pergamon in the source; do not retain them under Macedonia as well.','Мир после Киноскефал обязывал Филиппа V вывести гарнизоны из греческих городов Азии. С 188 года до н. э. три совпадающих островных контура отнесены в исходнике к Родосу или Пергаму; исключено дублирование в Македонии.','https://penelope.uchicago.edu/Thayer/E/Roman/Texts/Polybius/18%2A.html'],
 [9854,4,1769,[0],'Genoa ceded its rights to Corsica in 1768 and French forces conquered the island in 1769.','Генуя уступила права на Корсику в 1768 году; в 1769 остров заняла Франция.','https://www.napoleon.org/en/history-of-the-two-empires/biographies/paoli-pascal-philippe-antoine-also-known-as-pasquale-paoli/'],
 [9852,8,1762,[2,4,5,6],'Ferdinand inherited the Neapolitan throne in 1759 while his father Charles became king of Spain; the matching components are retained in the contemporary Naples record.','В 1759 году Фердинанд унаследовал неаполитанский престол, а его отец Карл стал королём Испании. Совпадающие компоненты остаются в записи Неаполя.','https://www.treccani.it/enciclopedia/ferdinando-i-di-borbone-re-delle-due-sicilie_%28Dizionario-Biografico%29/'],
 [11345,18,1840,[14],'The personal union with Hanover ended in 1837.','Личная уния с Ганновером завершилась в 1837 году.','https://researchbriefings.files.parliament.uk/documents/SN00683/SN00683.pdf'],
 [12589,74,1926,[40],'The treaty recognizing Cuban title to the Isle of Pines was ratified in 1925.','Договор о признании принадлежности острова Пинос Кубе ратифицирован в 1925 году.','https://history.state.gov/historicaldocuments/frus1925v02/d4'],
 [12589,74,1935,[37,38],'US forces withdrew from Haiti in 1934.','Американские войска покинули Гаити в 1934 году.','https://history.state.gov/countries/haiti'],
 [13036,61,1948,[42,43,44,45,46],'New Zealand adopted the Statute of Westminster in November 1947; this was no longer a British colony.','Новая Зеландия приняла Вестминстерский статут в ноябре 1947 года; это уже не британская колония.','https://nzhistory.govt.nz/statute-of-westminster-passed-confirming-nz-autonomy'],
 [13036,61,1948,[33,35,36],'Burma became independent on 4 January 1948.','Бирма получила независимость 4 января 1948 года.','https://history.state.gov/countries/burma'],
 [13036,61,1949,[20,41],'Newfoundland and Labrador joined Canada in March 1949.','Ньюфаундленд и Лабрадор вошли в состав Канады в марте 1949 года.','https://www.canada.ca/en/canadian-heritage/services/historical-boundaries-canada.html'],
 [13070,91,1949,[22,36],'Newfoundland and Labrador joined Canada in March 1949.','Ньюфаундленд и Лабрадор вошли в состав Канады в марте 1949 года.','https://www.canada.ca/en/canadian-heritage/services/historical-boundaries-canada.html'],
 [13161,18,1961,[14],'Cyprus became independent in 1960, except for the two sovereign base areas, which lack separate source geometry here.','Кипр стал независимым в 1960 году, кроме двух британских военных баз, отдельные контуры которых здесь отсутствуют.','https://www.gov.uk/government/publications/historical-background-information-on-nationality/historical-background-information-on-nationality-accessible'],
 [13161,18,1965,[15],'Malta became independent in September 1964.','Мальта получила независимость в сентябре 1964 года.','https://www.un.org/dppa/decolonization/en/history/former-trust-and-nsgts'],
 [13111,7,1951,[0,6],'Nationalist forces evacuated Hainan and the Chusan (Zhoushan) archipelago in 1950; this is a correction of effective control, not of competing sovereignty claims.','В 1950 году силы Китайской Республики эвакуировались с Хайнаня и архипелага Чжоушань. Уточнён фактический контроль, не юридические притязания.','https://history.state.gov/historicaldocuments/frus1950v06/d178'],
 [6167,5,1407,[0],'After alternating English and Scottish rule, the Isle of Man was granted by Henry IV to John Stanley in 1406.','После смены английской и шотландской власти Генрих IV передал остров Мэн Джону Стэнли в 1406 году.','https://manxnationalheritage.im/news/medieval-ring-declared-treasure/'],
 [11901,2,1890,[0],'Luxembourg was a separate sovereign grand duchy under a personal union, which ended in 1890.','Люксембург был отдельным великим герцогством в личной унии, завершившейся в 1890 году.','https://luxembourg.public.lu/en/society-and-culture/history/renaissance-dun-pays.html'],
 [13318,38,1971,[22,23,24],'Fiji became independent in 1970.','Фиджи получило независимость в 1970 году.',SURINAME_SOURCE],
 [13318,38,1973,[5,6,7,8,9,10,11,12,13,14,15,16,17],'The Bahamas became independent in 1973.','Багамы получили независимость в 1973 году.',SURINAME_SOURCE],
 [13318,38,1975,[1],'Grenada became independent in 1974.','Гренада получила независимость в 1974 году.',SURINAME_SOURCE],
 [13318,38,1979,[3,25,26,27,28,29,30,31,32,33,34,35],'Dominica and the Solomon Islands became independent in 1978.','Доминика и Соломоновы Острова получили независимость в 1978 году.',SURINAME_SOURCE],
 [13318,38,1979,[2],'Saint Lucia became independent in 1979.','Сент-Люсия получила независимость в 1979 году.',SURINAME_SOURCE],
 [13318,38,1982,[4],'Belize became independent in 1981.','Белиз получил независимость в 1981 году.',SURINAME_SOURCE],
 [13318,38,1985,[36],'Brunei became independent in 1984.','Бруней получил независимость в 1984 году.',SURINAME_SOURCE],
 [12994,12,1976,[8,9,10,11],'Papua New Guinea became independent in 1975; the four source components are its islands.','Папуа — Новая Гвинея получила независимость в 1975 году; исключены четыре её островных контура.',SURINAME_SOURCE],
 [12994,12,1946,[7],'Manawatāwhi / Three Kings Islands are in New Zealand, not Australia.','Манаватафи / острова Три-Кингс относятся к Новой Зеландии, а не Австралии.','https://www.doc.govt.nz/nature/habitats/offshore-islands/te-hiku-far-north-islands/'],
 [13247,19,1963,[4],'France recognized Algerian independence on 3 July 1962.','Франция признала независимость Алжира 3 июля 1962 года.','https://history.state.gov/countries/algeria/recognition'],
 [13247,19,1976,[16,17,18],'Grande Comore, Anjouan and Mohéli became independent in 1975; Mayotte remains separately administered and disputed.','Гранд-Комор, Анжуан и Мохели получили независимость в 1975 году; Майотта остаётся отдельно управляемой спорной территорией.',COMOROS],
 [13247,19,1978,[1],'Djibouti became independent in 1977.','Джибути получило независимость в 1977 году.',SURINAME_SOURCE],
 [13247,19,1961,[8],'The occupation of the Federal Republic of Germany ended in 1955; the source retains a German component.','Оккупационный режим ФРГ завершился в 1955 году; исходник сохраняет немецкий компонент.',GERMANY_OCCUPATION],
 [13247,19,1991,[9],'Four-power status in Berlin ended in 1990.','Четырёхсторонний статус Берлина завершился в 1990 году.',GERMANY_OCCUPATION],
 [13372,11,1976,[6,7,8,9],'These four source polygons are the Comoro Islands, not Cabo Verde; the Comoros require a separate dated record.','Четыре исходных контура относятся к Коморским островам, а не к Кабо-Верде; нужна отдельная датированная запись Комор.',COMOROS],
 [13646,11,2024,[6,7,8,9],'These four source polygons are the Comoro Islands, not Cabo Verde; the Comoros require a separate dated record.','Четыре исходных контура относятся к Коморским островам, а не к Кабо-Верде; нужна отдельная датированная запись Комор.',COMOROS],
 [13019,66,1949,[29,33],'The Republic of Korea was established in 1948 and recognized by the USA on 1 January 1949.','Республика Корея образована в 1948 году, признана США 1 января 1949 года.','https://history.state.gov/countries/korea-south'],
 [13019,66,1953,[28,50,51,52,53,54,55,56,57,58,59,60],'Allied occupation of mainland Japan ended in April 1952.','Союзная оккупация основной территории Японии завершилась в апреле 1952 года.',JAPAN_OCCUPATION],
 [13019,66,1954,[49],'Amami Islands reverted to Japanese administration in 1953.','Острова Амами возвращены под управление Японии в 1953 году.',RYUKYU],
 [13019,66,1956,[38],'Occupation status of the Federal Republic of Germany ended in May 1955.','Оккупационный режим ФРГ завершился в мае 1955 года.',GERMANY_OCCUPATION],
 [13279,51,1973,[38,39,41],'The Paris Peace Accords ended US combat and provided for withdrawal from Vietnam.','Парижские соглашения 1973 года предусматривали вывод американских войск из Вьетнама.','https://history.state.gov/historicaldocuments/frus1969-76v15/d74'],
 [13279,51,1973,[43],'Okinawa reverted to Japanese administration in 1972.','Окинава возвращена под управление Японии в 1972 году.',RYUKYU],
 [13279,51,1980,[17],'The Panama Canal Zone ceased to exist on 1 October 1979.','Зона Панамского канала упразднена 1 октября 1979 года.','https://history.state.gov/milestones/1977-1980/panama-canal'],
 [13279,51,1987,[34,35,36],'The Compact of Free Association entered into force in 1986 for Micronesia.','С 1986 года Микронезия — в свободной ассоциации с США.',SURINAME_SOURCE],
 [13279,51,1991,[49],'Four-power status in Berlin ended in 1990.','Четырёхсторонний статус Берлина завершился в 1990 году.',GERMANY_OCCUPATION],
 [13279,51,1995,[37],'Palau became independent in 1994.','Палау получило независимость в 1994 году.',SURINAME_SOURCE],
];
const exclusionsFor=(index,year,derived=[])=>[...componentExclusions,...derived].filter(r=>r[0]===index&&year>=r[2]&&(r[7]===undefined||year<=r[7]));
// A historically reviewed transition may be resolved by exact source equality
// when part indices differ among source revisions. Geographic boxes only restrict
// eligible already-identical components; no geometry is synthesized or clipped.
const confirmedOverlapPolicies=[
 // The Paris treaty returned occupied Crimean ports to Russia. Remove only
 // identical components present in a contemporary Russian source polygon.
 {index:11557,loser:/^Second French Empire$/,winner:/^Russian Empire$/,from:1857,to:1859,boxes:[[32.9,44.3,34.1,45.05]],reason:'Article IV of the Treaty of Paris (1856) restored occupied Russian towns and ports. Remove only exact Russian duplicate components around Sevastopol.',ru:'Статья IV Парижского мирного договора 1856 г. предусматривала возвращение занятых российских городов и портов. Исключаются только точные дубли российских компонентов в районе Севастополя.',source:'https://mjp.univ-perp.fr/traites/1856paris.htm'},
 {index:10767,loser:/Dutch East Indies/i,winner:/British|Great Britain/i,from:1812,to:1815,boxes:[[105,-9.5,114.75,-5.4]],reason:'British occupation of Java began in 1811 and Dutch government returned in 1816; retain exact contemporary British components in the intervening full years.',ru:'Британская оккупация Явы началась в 1811 году, нидерландская власть восстановлена в 1816 году. Одинаковые компоненты сохранены в британской записи в промежуточные полные годы.',source:'https://digitalcollections.anu.edu.au/entities/publication/d32c0b05-0085-4f2f-9286-1c5df071eb6f/full'},
 {index:10767,loser:/Dutch East Indies/i,winner:/British|Great Britain/i,from:1811,to:1816,boxes:[[127.7,-4.05,128.6,-3.2],[127.2,0.6,127.55,0.98]],reason:'Ambon and Ternate were occupied by Britain from 1810 until the Dutch restoration in 1817; exclude only exact British duplicate components.',ru:'Амбон и Тернате находились под британским управлением с 1810 года до восстановления нидерландской власти в 1817 году; исключены только точные дубли британских компонентов.',source:'https://www.cambridge.org/core/journals/itinerario/article/revolution-and-resistance-an-exploration-of-the-looping-effect-in-the-moluccas-in-1817/4B19594F36FAB6EEBF4B854A417A3CBA'},
 {index:11781,loser:/Dutch East Indies/i,winner:/British|Great Britain/i,from:1870,to:1872,boxes:[[92.4,6.5,94.3,9.7]],reason:'Britain formally took possession of the Nicobar Islands in 1869. Identical Dutch and British source components are attributed to the latter in subsequent full years.',ru:'В 1869 году Великобритания формально вступила во владение Никобарскими островами. Совпадающие нидерландские и британские компоненты в последующие полные годы отнесены к британской записи.',source:'https://nicobars.andaman.nic.in/history/'},
 {index:12119,loser:/British|Great Britain/i,winner:/German Empire/i,winnerIndex:12069,from:1895,to:1898,boxes:[[156.25,-7.55,157.65,-6.35],[158,-8.8,159.95,-7.05],[155.3,-7.6,156.4,-6.6]],reason:'Choiseul, Isabel, Shortland and adjacent northern Solomon islands were German until the Anglo-German convention of November 1899. Preserve exact German rather than premature British components.',ru:'Шуазёль, Исабель, Шортленд и соседние северные острова Соломонова архипелага оставались германскими до англо-германской конвенции ноября 1899 года. Сохранены германские, а не преждевременные британские дубли.',source:'https://gazette.slv.vic.gov.au/images/1900/V/general/110.pdf'},
];
const rawParts=f=>f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates;
// The reviewed register is pinned to the exact source release. A component
// is never removed on the strength of an index alone: check both geometries,
// their dates, and the reviewed hash. The reconstruction queue remains open.
export const territorialBatch=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-batch-989.json',import.meta.url),'utf8'));
// Use the same source-size gate for normalization and annual-pack generation.
// Small test fixtures deliberately omit the source-indexed editorial reviews.
const REVIEWED_SOURCE_MIN_FEATURES=Math.max(...territorialBatch.rows.map(r=>Math.max(r.source,r.other)));
export const territorialResolutions=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-batch-989-resolutions.json',import.meta.url),'utf8'));
export const lifouReconstruction=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-lifou-1856-1863.json',import.meta.url),'utf8'));
export const mareReconstruction=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-mare-1858.json',import.meta.url),'utf8'));
export const davaoCoast=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-davao-coast.json',import.meta.url),'utf8'));
export const independentIslands=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-independent-islands.json',import.meta.url),'utf8'));
export const independentIslandGeometry=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-independent-islands-geometry.json',import.meta.url),'utf8'));
independentIslandGeometry.push(...JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-microstate-geometry.json',import.meta.url),'utf8')));
independentIslands.states.push(
 {iso:'LIE',wikidata:'Q347',from:1990,name:'Liechtenstein',nameRu:'Лихтенштейн',neighbors:[13108,13662,13045,13499,13699],reasonRu:'Княжество существовало до вступления в ООН в 1990 году; его границы устойчивы на протяжении столетий.',sources:['https://www.liechtensteinusa.org/history','https://www.llv.li/en/national-administration/civil-engineering-and-geoinformation-office/national-survey/sovereign-borders']},
 {iso:'SMR',wikidata:'Q238',from:1992,name:'San Marino',nameRu:'Сан-Марино',neighbors:[13384,13794],reasonRu:'Республика существовала до вступления в ООН в 1992 году; последнее территориальное расширение состоялось в 1463 году.',sources:['https://www.elezioni.sm/on-line/home/elezioni-giunte/cenni-storici-e-curiosita.html']}
);
export const independenceTransitions=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-independence-transitions.json',import.meta.url),'utf8'));
export const modernIslandGeography=JSON.parse(fs.readFileSync(new URL('../docs/historical-atlas-modern-island-geometries-20261128.json',import.meta.url),'utf8'));
export function deriveTerritorialBatch(features,batch=territorialBatch){
 const exclusions=[],pending=[],resolved=[],restorations=[],relabels=new Map(),attributions=[],extensions=[],seen=new Set(),transfers=[],subtractions=[],pendingExtensions=[];
 const transfer=territorialResolutions.transfer,ceylon=territorialResolutions.ceylonTransfer,mindanao=territorialResolutions.mindanaoReview;
 assert.equal(batch.sourceSha256,PINNED_SOURCE_SHA256);
 for(const row of batch.rows){
  const {source,part,other,otherParts,hash,from,to,status,group,evidence}=row;
  const f=features[source],counterpart=features[other];
  assert.ok(f&&counterpart,`Missing reviewed source pair ${source}:${other}`);
  assert.ok(f.properties.Type==='POLITY'&&counterpart.properties.Type==='POLITY');
  assert.ok(from<=to&&f.properties.FromYear<=from&&f.properties.ToYear>=to&&counterpart.properties.FromYear<=from&&counterpart.properties.ToYear>=to,`Reviewed interval changed ${source}:${part}`);
  const parts=rawParts(f),otherGeometry=rawParts(counterpart);
  assert.equal(componentHash(parts[part]),hash,`Reviewed geometry changed ${source}:${part}`);
  assert.ok(otherParts.length&&otherParts.every(p=>componentHash(otherGeometry[p])===hash),`Counterpart geometry changed ${other}`);
  assert.ok(status==='ready'||status==='reconstruct');
  const reason=group===mindanao.group?mindanao.reasonRu:batch.descriptions[group];assert.ok(reason&&evidence.startsWith('https://github.com/Vue-Jay/interactive-board-next/pull/364#issuecomment-'));
  for(let year=from;year<=to;year++){if(year===0)continue;const key=`${source}:${hash}:${year}`;assert.ok(!seen.has(key),`Duplicate reviewed component-year ${key}`);seen.add(key);}
  const component=territorialResolutions.componentRestorations[hash];
  const retained=territorialResolutions.retained[group],restored=territorialResolutions.restored[group]??(component?.group===group?component:undefined),relabel=territorialResolutions.relabel[group],moved=group===transfer.group?transfer:group===ceylon.group?ceylon:undefined;
  const decision=status==='reconstruct'?(retained??restored??relabel??moved):undefined;
  const pendingReview=group===mindanao.group?mindanao:territorialResolutions.pendingIslandReviews[group];
  const rule=[source,parts.length,from,[part],status==='ready'?'Historically reviewed exact duplicate: '+group+'.':decision?decision.reason:pendingReview?.reason??'Incorrect or conflated political attribution; territorial reconstruction is still pending: '+group+'.',decision?.reasonRu??(status==='reconstruct'?pendingReview?.reasonRu:undefined)??reason,decision?.sources[0]??(status==='reconstruct'?pendingReview?.sources[0]:undefined)??evidence,to];
  // Unresolved original contours must not be presented as established filled
  // political boundaries. Preserve their source parts as explicit open issues.
  // Relabel a wholly misidentified island rather than deleting its geography.
  if(!relabel?.indices.includes(source))exclusions.push(rule);
  if(status==='reconstruct'&&decision){
   assert.ok(decision.sources.length&&decision.sources.every(s=>s.startsWith('https://')));
   resolved.push({...row,mode:retained?'retained':restored?'restored':moved?'transfer':'relabel',target:retained?other:restored?restored.anchor:moved?undefined:relabel.indices.find(i=>features[i].properties.FromYear<=from&&features[i].properties.ToYear>=to)});
   if(retained)attributions.push({source:other,part:otherParts[0],hash,group,from,to,reason:retained.reasonRu,sources:retained.sources});
   if(restored&&source===restored.anchor){
    const transition=restored.transition?.year;
    const ranges=transition>from&&transition<=to?[[from,transition-1],[transition,to]]:[[from,to]];
    for(const [start,end] of ranges)restorations.push({...row,from:start,to:end,decision,geometry:{type:'MultiPolygon',coordinates:[parts[part]]}});
   }
   if(restored?.excludeCounterpart)exclusions.push([other,otherGeometry.length,from,otherParts,decision.reason,decision.reasonRu,decision.sources[0],to]);
  }else if(status==='reconstruct')pending.push({...row,reason:pendingReview?.reasonRu??reason,geometry:{type:'Polygon',coordinates:parts[part]},counterpartName:counterpart.properties.Name,...(pendingReview?{sources:pendingReview.sources}:{})});
 }
 for(const [group,decision] of Object.entries(territorialResolutions.relabel))for(const index of decision.indices){
  const f=features[index];assert.equal(f.properties.Name,'Saint Kitts');assert.equal(rawParts(f).length,1);assert.equal(componentHash(rawParts(f)[0]),decision.hash);
  relabels.set(index,{...decision,group});
 }
 // Extend exact, historically justified island corrections to adjacent years
 // that were not duplicates in the original 989-case registry.
 const extensionKeys=new Set();
 // The exact same entire-island geometry continued outside the duplicate
 // interval. Do not turn cessation of the duplicate into evidence of control.
 for(const [group,routes,review] of [[mindanao.group,mindanao.pendingRoutes,mindanao],['Малакка',territorialResolutions.malaccaPendingRoutes,territorialResolutions.pendingIslandReviews['Малакка']]])for(const [source,part,from,to,other] of routes){
  const f=features[source],parts=rawParts(f);
  const original=batch.rows.find(r=>r.group===group&&((r.source===source&&r.other===other)||(r.source===other&&r.other===source)));
  assert.ok(original);const hash=original.hash;
  assert.equal(componentHash(parts[part]),hash);assert.ok(f.properties.FromYear<=from&&f.properties.ToYear>=to);
  assert.ok(rawParts(features[other]).some(p=>componentHash(p)===hash));
  for(let year=from;year<=to;year++){const key=`${source}:${hash}:${year}`;assert.ok(!seen.has(key)&&!extensionKeys.has(key));extensionKeys.add(key);}
  const issue={source,part,from,to,other,hash,group,status:'reconstruct',reason:review.reasonRu,evidence:original.evidence,sources:review.sources,geometry:{type:'Polygon',coordinates:parts[part]},counterpartName:group===mindanao.group?'Местные политические образования (границы не установлены)':'Нидерландская Малакка и соседние владения (границы не установлены)'};
  const regional=group===mindanao.group?territorialResolutions.componentRestorations[hash]:undefined;
  if(regional){
   restorations.push({...issue,decision:regional,geometry:{type:'MultiPolygon',coordinates:[parts[part]]}});
   extensions.push({source,part,from,to,group,hash});
   exclusions.push([source,parts.length,from,[part],regional.reason,regional.reasonRu,regional.sources[0],to]);
  }else{
   pending.push(issue);pendingExtensions.push(issue);exclusions.push([source,parts.length,from,[part],review.reason,review.reasonRu,review.sources[0],to]);
  }
 }
 for(const ext of territorialResolutions.extensions){
  const {source,part,from,to,group,other,otherPart}=ext,f=features[source],parts=rawParts(f),hash=batch.rows.find(r=>r.group===group).hash;
  assert.ok(f.properties.Type==='POLITY'&&f.properties.FromYear<=from&&f.properties.ToYear>=to&&from<=to);assert.equal(componentHash(parts[part]),hash);
  for(let y=from;y<=to;y++){const key=`${source}:${hash}:${y}`;assert.ok(!seen.has(key)&&!extensionKeys.has(key),`Extension overlaps reviewed registry ${source}/${y}`);extensionKeys.add(key);}
  let decision=territorialResolutions.restored[group];
  if(group==='Сент-Круа')decision={...territorialResolutions.relabel[group],entity:'saint-croix',reason:'Saint Croix was transferred to the United States on 31 March 1917; restore the exact island separately from the British colonial aggregate.',reasonRu:'Сент-Круа передан США 31 марта 1917 года. В переходном 1917 году показана новая принадлежность; исходный контур острова отделён от британского колониального объединения.'};
  if(other!==undefined){
   const target=features[other];assert.ok(target.properties.FromYear<=from&&target.properties.ToYear>=to);assert.equal(componentHash(rawParts(target)[otherPart]),hash);
   decision={...decision,reason:from<1816?'Bangka was ceded to the British in 1812; preserve its matching British source component in 1813.':'Following the 1816 handover, retain the matching Dutch component, not Palembang.',reasonRu:from<1816?'Банка перешла к британцам в 1812 году; в 1813 году сохранён совпадающий британский контур.':'После передачи в 1816 году сохранён нидерландский контур Банки, а не принадлежность Палембангу.'};
   attributions.push({source:other,part:otherPart,hash,group,from,to,reason:decision.reasonRu,sources:decision.sources});
  }else{
   if(group==='Исландия')decision={...decision,reason:decision.reason.replace('under the 1941 defence agreement','during British and US military presence, with sovereignty expressly recognized in the 1941 defence agreement'),reasonRu:decision.reasonRu.replace('по соглашению об обороне 1941 года','во время британского и американского военного присутствия; суверенитет прямо признан соглашением об обороне 1941 года')};
   if(group==='Мафия')decision={...decision,reason:'The island was German following the 1890 agreement; British military capture occurred only in 1915.',reasonRu:'После соглашения 1890 года Мафия входила в Германскую Восточную Африку; британское завоевание острова произошло только в 1915 году.'};
   restorations.push({...ext,hash,decision,geometry:{type:'MultiPolygon',coordinates:[parts[part]]}});
  }
  extensions.push({...ext,hash});exclusions.push([source,parts.length,from,[part],decision.reason,decision.reasonRu,decision.sources[0],to]);
 }
 // Transfer the same independently identified cell into the contemporaneous
 // Savoy outline. Preserve the original component hash and both source dates.
 for(const [source,part,from,to] of transfer.routes){
  const f=features[source],parts=rawParts(f);assert.equal(componentHash(parts[part]),transfer.hash);
  assert.ok(f.properties.FromYear<=from&&f.properties.ToYear>=to);
  for(let year=from;year<=to;year++){
   const targets=transfer.targets.filter(i=>features[i].properties.FromYear<=year&&features[i].properties.ToYear>=year);
   assert.equal(targets.length,1,`Missing unique Savoy target ${year}`);const target=targets[0];assert.ok(['County of Savoy','House of Savoy'].includes(features[target].properties.Name));
   const last=transfers.at(-1);if(last&&last.target===target&&last.source===source&&last.part===part&&last.to+1===year)last.to=year;
   else transfers.push({source,part,target,from:year,to:year,decision:transfer});
   const key=`${source}:${transfer.hash}:${year}`;
   if(!seen.has(key)){
    assert.ok(!extensionKeys.has(key));extensionKeys.add(key);
    extensions.push({source,part,from:year,to:year,group:transfer.group,hash:transfer.hash,mode:'transfer',target});
    exclusions.push([source,parts.length,year,[part],transfer.reason,transfer.reasonRu,transfer.sources[0],year]);
   }
  }
 }
 // Restore the two eastern Ceylon cells only once, excluding their competing
 // colonial copies; the source revisions and exact component hashes are pinned.
 for(const [source,part,from,to] of ceylon.routes){
  const f=features[source],parts=rawParts(f),hash=componentHash(parts[part]);
  assert.ok(batch.rows.some(r=>r.group===ceylon.group&&r.hash===hash));
  assert.ok(f.properties.FromYear<=from&&f.properties.ToYear>=to&&features[ceylon.target].properties.FromYear<=from&&features[ceylon.target].properties.ToYear>=to);
  if(source!==9054)transfers.push({source,part,target:ceylon.target,from,to,decision:ceylon,hash});
  for(let year=from;year<=to;year++){
   const key=`${source}:${hash}:${year}`;if(seen.has(key))continue;
   assert.ok(!extensionKeys.has(key));extensionKeys.add(key);
   extensions.push({source,part,from:year,to:year,group:ceylon.group,hash,mode:'transfer',target:ceylon.target});
   exclusions.push([source,parts.length,year,[part],ceylon.reason,ceylon.reasonRu,ceylon.sources[0],year]);
  }
 }
 // Elba is a physically separate, exact island component. Tuscany's
 // mainland is available as a dated target only through 1847. Preserve the
 // island as a distinct documented restoration thereafter; do not guess
 // the missing mainland boundaries from the Austrian aggregate.
 const elba=territorialResolutions.elbaTransfer;
 const registerIslandCorrection=(source,part,from,to,decision,target,mergeRestoration=false)=>{
  const f=features[source],parts=rawParts(f),hash=componentHash(parts[part]);
  assert.equal(hash,decision.hash);assert.ok(f.properties.Type==='POLITY'&&f.properties.FromYear<=from&&f.properties.ToYear>=to);
  if(target!==undefined){
   const t=features[target];assert.ok(t.properties.FromYear<=from&&t.properties.ToYear>=to);
   transfers.push({source,part,target,from,to,decision});
  }else if(mergeRestoration){
   const r=restorations.find(r=>r.source===source&&r.from===from&&r.to===to&&r.hash===elba.hash);
   assert.ok(r&&r.geometry.coordinates.length===1);
   assert.equal(polygonClipping.intersection(r.geometry.coordinates,parts[part]).length,0);
   r.parts=[r.part,part];r.geometry.coordinates.push(parts[part]);r.decision={...decision,identitySource:elba.target};
  }else restorations.push({source,part,from,to,hash,group:decision.group,decision,geometry:{type:'MultiPolygon',coordinates:[parts[part]]}});
  for(let year=from;year<=to;year++){
   const key=`${source}:${hash}:${year}`;assert.ok(!seen.has(key)&&!extensionKeys.has(key));extensionKeys.add(key);
   extensions.push({source,part,from:year,to:year,group:decision.group,hash,...(target===undefined?{}:{mode:'transfer',target})});
  }
  if(!decision.alreadyExcluded)exclusions.push([source,parts.length,from,[part],decision.reason,decision.reasonRu,decision.sources[0],to]);
 };
 assert.equal(features[elba.target].properties.Name,'Grand Duchy of Tuscany');
 for(const [source,part,from,to] of elba.routes){
  assert.equal(features[source].properties.Name,'Austrian Empire');
  registerIslandCorrection(source,part,from,to,elba,to<=1847?elba.target:undefined);
 }
 const tuscany=territorialResolutions.tuscanyMainland;
 for(const [source,part,from,to] of tuscany.routes){
  const early=to<=1847,decision={...tuscany,hash:early?tuscany.earlyHash:tuscany.lateHash};
  assert.equal(features[source].properties.Name,'Austrian Empire');
  assert.ok(capitalInsideCountry([11.2558,43.7696],{type:'Polygon',coordinates:rawParts(features[source])[part]}));
  registerIslandCorrection(source,part,from,to,decision,early?elba.target:undefined,!early);
 }
 const provisional={...elba,...elba.provisional};
 assert.equal(features[provisional.source].properties.Name,'Kingdom of Sardinia');
 registerIslandCorrection(provisional.source,provisional.part,provisional.from,provisional.to,provisional);
 const angloCorsican=territorialResolutions.angloCorsicanRestoration;
 assert.equal(features[angloCorsican.source].properties.Name,'Kingdom of Great Britain');
 registerIslandCorrection(angloCorsican.source,angloCorsican.part,angloCorsican.from,angloCorsican.to,angloCorsican);
 const corsica1796=territorialResolutions.corsica1796;
 assert.equal(features[corsica1796.source].properties.Name,'Kingdom of Great Britain');
 assert.equal(features[corsica1796.target].properties.Name,'French Directory');
 registerIslandCorrection(corsica1796.source,corsica1796.part,corsica1796.from,corsica1796.to,corsica1796,corsica1796.target);
 for(const d of territorialResolutions.datedIslandCorrections)registerIslandCorrection(d.source,d.part,d.from,d.to,d,d.target);
 for(const d of territorialResolutions.bracketedIslandRestorations){
  const before=features[d.before.index],after=features[d.after.index],target=features[d.target];
  assert.equal(before.properties.ToYear,d.year-1);assert.equal(after.properties.FromYear,d.year+1);
  assert.equal(target.properties.Name,'Free French');assert.ok(target.properties.FromYear<=d.year&&target.properties.ToYear>=d.year);
  assert.equal(componentHash(rawParts(before)[d.before.part]),d.hash);assert.equal(componentHash(rawParts(after)[d.after.part]),d.hash);
  assert.ok(!features.some(f=>f.properties.FromYear<=d.year&&f.properties.ToYear>=d.year&&rawParts(f).some(p=>componentHash(p)===d.hash)),`Existing island ${d.group}/${d.year}`);
  transfers.push({source:d.before.index,part:d.before.part,target:d.target,from:d.year,to:d.year,decision:d,temporalWitness:{before:d.before,after:d.after,year:d.year,hash:d.hash}});
 }
 // Reassemble the missing independent state from its three exact island
 // cells. The Cabo Verde exclusions alone had left it entirely absent.
 const comoros=territorialResolutions.independentComoros;
 for(const [source,from,to,parts] of comoros.routes){
  const raw=rawParts(features[source]);
  assert.deepEqual(parts.map(p=>componentHash(raw[p])),comoros.hashes);
  for(const [i,part] of parts.entries()){
   registerIslandCorrection(source,part,from,to,{...comoros,hash:comoros.hashes[i]});
  }
  const individual=restorations.splice(-parts.length,parts.length);
  assert.ok(individual.every(r=>r.source===source&&r.from===from&&r.to===to&&r.decision.entity===comoros.entity));
  restorations.push({...individual[0],parts,geometry:{type:'MultiPolygon',coordinates:parts.map(p=>raw[p])}});
 }
 const mayotte=territorialResolutions.mayotte2024;
 registerIslandCorrection(mayotte.source,mayotte.part,mayotte.from,mayotte.to,mayotte,mayotte.target);
 assert.equal(componentHash(rawParts(features[13247])[15]),mayotte.hash);
 attributions.push({source:13247,part:15,hash:mayotte.hash,group:mayotte.group,from:1975,to:2023,reason:mayotte.reasonRu,sources:mayotte.sources});
 // Restore gaps at independence using cells that actually exist in the
 // same year. A separately dated successor is an exact geometric witness,
 // not a substitute geometry or a guess at a missing frontier.
 for(const d of territorialResolutions.independenceGapRestorations){
  const raw=rawParts(features[d.source]),reference=features[d.geometryReference??d.identitySource];
  assert.ok(reference.properties.FromYear===d.to+1&&reference.properties.Type==='POLITY');
  const hashes=d.parts.map(p=>componentHash(raw[p]));
  assert.deepEqual([...hashes].sort(),rawParts(reference).map(componentHash).sort());
  const decision={...d,reason:d.reason??`Independence in ${d.year}; the exact same-year components match the subsequent independent state, whose candidate geometry is preserved.`,reasonRu:d.reasonRu??`Независимость с ${d.year} года. Датированные исходные компоненты полностью совпадают с последующей записью независимого государства; сохранён предварительный контур источника.`,sources:d.sources??['https://www.un.org/dppa/decolonization/en/history/former-trust-and-nsgts']};
  for(const [i,part] of d.parts.entries())registerIslandCorrection(d.source,part,d.from,d.to,{...decision,hash:hashes[i]});
  const individual=restorations.splice(-d.parts.length,d.parts.length);
  assert.ok(individual.every(r=>r.source===d.source&&r.from===d.from&&r.to===d.to&&r.decision.entity===d.entity));
  restorations.push({...individual[0],parts:d.parts,geometry:{type:'MultiPolygon',coordinates:d.parts.map(p=>raw[p])}});
 }
 const davao=territorialResolutions.davaoTransfer;
 assert.equal(features[davao.target].properties.Name,'Spanish Empire');
 for(const [source,part,from,to] of davao.routes){
  assert.equal(features[source].properties.Name,'Sultanate of Maguindanao');
  assert.ok(capitalInsideCountry([125.612,7.075],{type:'Polygon',coordinates:rawParts(features[source])[part]}));
  registerIslandCorrection(source,part,from,to,davao,davao.target);
 }
 // Legal sovereignty, not transient military control: preserve the exact
 // source cell east of the Var and remove only its overlap with France.
 const nice={...territorialResolutions.niceLegalRestoration,hash:transfer.hash};
 for(const [source,part,from,to] of nice.routes){
  const f=features[source],parts=rawParts(f);assert.equal(componentHash(parts[part]),transfer.hash);
  assert.ok(f.properties.FromYear<=from&&f.properties.ToYear>=to&&f.properties.Name==='Republic of Genoa');
  registerIslandCorrection(source,part,from,to,nice);
  for(const target of nice.frenchTargets){
   const french=features[target];assert.equal(french.properties.Name,'Kingdom of France');
   const start=Math.max(from,french.properties.FromYear),end=Math.min(to,french.properties.ToYear);
   if(start>end)continue;
   assert.ok(polygonClipping.intersection(french.geometry.coordinates,parts[part]).length);
   subtractions.push({target,source,part,from:start,to:end,decision:nice});
  }
  for(let year=from;year<=to;year++)assert.equal(subtractions.filter(s=>s.source===source&&s.from<=year&&s.to>=year).length,1);
 }
 // The exact Great and Little Nicobar source polygons were systematically
 // misassigned in later source revisions, even when no duplicate was present.
 const islandHashes=['great-nicobar','little-nicobar'].map(entity=>Object.keys(territorialResolutions.componentRestorations).find(h=>territorialResolutions.componentRestorations[h].entity===entity));
 assert.ok(islandHashes.every(Boolean));
 for(const [kind,routes] of Object.entries(territorialResolutions.nicobarExtensions))for(const [source,great,little,from,to] of routes){
  const f=features[source],parts=rawParts(f);
  assert.ok(f.properties.FromYear<=from&&f.properties.ToYear>=to);
  for(const [part,k] of [[great,0],[little,1]]){
   const hash=islandHashes[k],d=territorialResolutions.componentRestorations[hash];assert.equal(componentHash(parts[part]),hash);
   for(let year=from;year<=to;year++){
    const key=`${source}:${hash}:${year}`;if(seen.has(key))continue;assert.ok(!extensionKeys.has(key));extensionKeys.add(key);
    const ext={source,part,from:year,to:year,hash,group:kind==='austrian'?'Nicobar':'Никобары'};
    let decision;
    if(kind==='austrian'||kind==='british'){
     const other=kind==='austrian'?9940:11836,otherPart=kind==='austrian'?k:k===0?1:3;
     assert.equal(componentHash(rawParts(features[other])[otherPart]),hash);assert.ok(features[other].properties.FromYear<=year&&features[other].properties.ToYear>=year);
     decision=kind==='austrian'?territorialResolutions.retained.Nicobar:d;
     attributions.push({source:other,part:otherPart,hash,group:ext.group,from:year,to:year,reason:decision.reasonRu,sources:decision.sources});
     extensions.push({...ext,other,otherPart});
    }else{
     assert.equal(kind,'dutch');const island=k===0?'Great Nicobar':'Little Nicobar',ru=k===0?'Большой Никобар':'Малый Никобар';
     decision={...d,transition:undefined,name:`${island} (Danish claim; local communities)`,nameRu:`${ru} (датская претензия; местные общины)`,reason:'Denmark maintained a nominal claim until 1868, despite withdrawal of its establishment in 1848; no Dutch sovereignty. Preserve the local island geography without claiming effective island-wide control.',reasonRu:'Дания сохраняла номинальные притязания до 1868 года, несмотря на уход администрации в 1848 году. Нидерландского суверенитета не было. Контур острова не означает единой эффективной колониальной власти.'};
     restorations.push({...ext,decision,geometry:{type:'MultiPolygon',coordinates:[parts[part]]}});extensions.push(ext);
    }
    exclusions.push([source,parts.length,year,[part],decision.reason,decision.reasonRu,decision.sources[0],year]);
   }
  }
 }
 for(const row of resolved.filter(r=>r.mode==='transfer'))for(let y=row.from;y<=row.to;y++)assert.ok(transfers.some(t=>t.from<=y&&t.to>=y&&(t.hash??t.decision.hash)===row.hash),`Missing transfer ${y}`);
 for(const row of resolved.filter(r=>r.mode==='restored'))for(let y=row.from;y<=row.to;y++)assert.ok(restorations.some(r=>r.source===row.target&&r.hash===row.hash&&r.from<=y&&r.to>=y),`Missing restored component ${row.group}/${y}`);
 return {exclusions,pending,resolved,restorations,relabels,attributions,extensions,transfers,subtractions,pendingExtensions,count:seen.size};
}
const withinBox=(polygon,box)=>polygon.every(ring=>ring.every(([x,y])=>x>=box[0]&&x<=box[2]&&y>=box[1]&&y<=box[3]));
// Regional diagnostic artifact 15630449969, pinned geometry IDs. These are
// conditional school-scale transfers of existing components, never a new border.
// A failed geometric witness leaves the candidate open and changes no polygons.
export const russianAnnexationRoutes=[
 {
  "source": 7499,
  "target": 7487,
  "witness": 7533,
  "from": 1478,
  "to": 1481,
  "names": [
   "Novgorod Republic",
   "Grand Principality of Moscow",
   "Grand Principality of Moscow"
  ],
  "hashes": [
   "eb91e58b71510cd2500ec843a94072feaf993dca0e3522d65147bc577da77845",
   "27fa5bee934ea0ec2d0bf7fc8eebe8144c08c127dab56f3bc40f7ad277f7bba6",
   "3b58f3cd912ee13b72aeeb17c4d8fa775b962d1c073f573adfb843d7d498aebe"
  ],
  "blockedAnchors": [
   [
    28.19,
    59.38
   ]
  ],
  "sources": [
   "https://www.prlib.ru/item/400164",
   "https://www.prlib.ru/node/619451"
  ],
  "reasonRu": "Новгород присоединён к Москве в 1478 г. Переносится только целиком подтверждаемый последующим московским контуром исходный компонент, без захвата Нарвы и соседних владений.",
  "requiredAnchor": [
   31.275,
   58.521
  ]
 },
 {
  "source": 7747,
  "target": 7769,
  "witness": 7804,
  "from": 1510,
  "to": 1511,
  "names": [
   "Pskov Republic",
   "Grand Principality of Moscow",
   "Grand Principality of Moscow"
  ],
  "hashes": [
   "d764592d68755787968eba08d99733b0edec17c2b31b99a1f2d474df07e55f83",
   "3fdd3e478a45ae595a9c9a43b45f2bc1c775626b4d28fe6505b1702c506c18d8",
   "6f98e7bfa893f9392af7ffd92537bc9c03bf5d9222a8861ad58677659716a230"
  ],
  "sources": [
   "https://www.prlib.ru/history/619666",
   "https://old.bibliopskov.ru/pskov1510.htm"
  ],
  "reasonRu": "Псков вошёл в состав Московского государства в 1510 г. Переносится исходный компонент при подтверждении последующим контуром и отсутствии пересечения соседних владений.",
  "requiredAnchor": [
   28.3318,
   57.8194
  ]
 },
 {
  "source": 10852,
  "target": 10872,
  "witness": 10921,
  "from": 1813,
  "to": 1813,
  "names": [
   "First French Empire",
   "Russian Empire",
   "Russian Empire"
  ],
  "hashes": [
   "89f1f528e5b980fa47bdf53312d1e1b7b512061ac30531167dbfb2e70256c178",
   "1d3c243198836a451be1b719ea6712dda682596c8ee4c6f5d30f3aa516b20b90",
   "a59184e7c41750bf889f1901c721c631eec2ba1d07f1244e9be09a9c6625b975"
  ],
  "maxWitnessEdgeArea": 0.009,
  "maxWitnessEdgeFraction": 0.0008,
  "before": 10822,
  "beforeHash": "201750711d350d8e4b308fd1782e57a4caf20d3429b0cd5c1a1b5a2c3d4cfb2f",
  "sources": [
   "https://www.prlib.ru/history/618922",
   "https://docs.historyrussia.org/ru/indexes/values/1829794?view=grid"
  ],
  "reasonRu": "Французская оккупация западных российских губерний завершилась в 1812 г. В карте 1813 г. восстанавливается ранее российский компонент, содержащий Смоленск, Минск и Вильно. Небольшое расхождение оцифрованных контуров допускается только в пределах школьной точности.",
  "witnessAnchors": [[32.045,54.782],[27.5615,53.9045],[25.2797,54.6872]],
  "requiredAnchor": [
   32.045,
   54.782
  ]
 },
 {
  "source": 7517,
  "target": 7533,
  "witness": 7571,
  "from": 1485,
  "to": 1486,
  "names": [
   "Tver",
   "Grand Principality of Moscow",
   "Grand Principality of Moscow"
  ],
  "hashes": [
   "97624e1e4cdccecc45936de7a63c5251a1f7beaf509dc1f990e64c24c5bac6d9",
   "3b58f3cd912ee13b72aeeb17c4d8fa775b962d1c073f573adfb843d7d498aebe",
   "f9fe022cee5e8b69f9f5c554b64ae5d5e5c453a6c276c0c147a355c7c0ba4d4f"
  ],
  "requiredAnchor": [
   35.9176,
   56.8587
  ],
  "sources": [
   "https://www.prlib.ru/news/659248",
   "https://www.prlib.ru/section/2022620"
  ],
  "reasonRu": "Тверь присоединена Иваном III в 1485 г.; первый полный год — 1486. Допустимо исключить дублирующий компонент либо передать его, только если он содержит Тверь и полностью подтверждён следующим московским контуром."
 },
 {
  "source": 7776,
  "target": 7804,
  "witness": 7817,
  "from": 1515,
  "to": 1515,
  "names": [
   "House of Jagiellon",
   "Grand Principality of Moscow",
   "Grand Principality of Moscow"
  ],
  "hashes": [
   "e8a90b559d5b0971eb8ab7fe6a729edaf94e0db18f8ca1a5a07ff39a0ae005ac",
   "6f98e7bfa893f9392af7ffd92537bc9c03bf5d9222a8861ad58677659716a230",
   "be33a2281f33ffe357d9f269d1cf0d67aed4190fbacad2fa732b69786e0da4ba"
  ],
  "requiredAnchor": [
   32.045,
   54.782
  ],
  "blockedAnchors": [
   [
    25.2797,
    54.6872
   ],
   [
    27.5615,
    53.9045
   ]
  ],
  "sources": [
   "https://www.prlib.ru/news/1273223",
   "https://www.prlib.ru/history/619666"
  ],
  "reasonRu": "Василий III овладел Смоленском в 1514 г. В 1515 г. рассматривается перенос только исходного компонента, содержащего Смоленск, не содержащего Вильну и Минск и полностью подтверждённого последующим московским контуром."
 }
];
// First complete calendar year after the bilateral 1875 treaty. Both raw
// source rows retained the pre-treaty attribution for 1876. Do not generalize
// this island-specific witness rule to mainland/frontier transfers, and do not
// extrapolate the source's coarse cells into modern territorial claims.
const sakhalinExchangeEvidence=Object.freeze({
 year:1876,
 sources:['https://www.mofa.go.jp/region/europe/russia/territory/edition92/period2.html',
  'https://www.prlib.ru/history/619225','https://www.prlib.ru/item/1695808'],
 records:[
  [11882,'Empire of Japan',1870,1876,'f6c37bff455995cb38d66d22088816d0241c7a6c59690131d936c42a06ba6039'],
  [11915,'Russian Empire',1873,1876,'86356eec0059b0bad75312c9e3522956f2a00e0bc26650c6b50f1eccedc2cfd6'],
  [11955,'Russian Empire',1877,1879,'78c80f0ccb81fbb7f2b4a4fa4cc35cea26ff58f603820494fc63adabd3a864f4'],
  [11959,'Empire of Japan',1877,1879,'2d0dcfc6a6b97925b4352df8b183440dbc4355eb09ab1302eb3fa309fa81e6f3']
 ]
});
export function deriveSakhalinExchange1876(features,existingExclusions=[]){
 const {year,sources,records}=sakhalinExchangeEvidence;
 const fail=reason=>({exclusions:[],transfers:[],checks:[{year,status:'no-safe-bilateral-exchange',reason}]});
 const [japan,russia,afterRussia,afterJapan]=records.map(([index])=>features[index]);
 if(!records.every(([index,name,from,to,hash])=>{
  const f=features[index];return f?.properties?.Type==='POLITY'&&f.properties.Name===name&&f.properties.FromYear===from&&f.properties.ToYear===to&&sha256(JSON.stringify(f.geometry))===hash;
 }))return fail('source-mismatch');
 const area=g=>g.reduce((n,p)=>n+p.reduce((a,r,i)=>a+(i===0?1:-1)*Math.abs(r.slice(1).reduce((sum,q,j)=>sum+r[j][0]*q[1]-q[0]*r[j][1],0))/2,0),0);
 const bbox=p=>p[0].reduce(([x,y,X,Y],[a,b])=>[Math.min(x,a),Math.min(y,b),Math.max(X,a),Math.max(Y,b)],[Infinity,Infinity,-Infinity,-Infinity]);
 const overlapBox=(a,b)=>a[0]<b[2]&&b[0]<a[2]&&a[1]<b[3]&&b[1]<a[3];
 const excluded=(index,part)=>exclusionsFor(index,year,existingExclusions).some(e=>e[3].includes(part));
 const jp=rawParts(japan),ru=rawParts(russia),nextRu=rawParts(afterRussia),nextJp=rawParts(afterJapan);
 const eps=1e-8;
 try{
  const south=jp[19],north=ru[20],later=nextRu[16];
  // The actual island is bounded by the straits. Two contemporary pieces
  // must meet along their interior seam and together reproduce the entire
  // *same island* in the subsequent record. The original component, not
  // the subsequent coastline, is transferred. Source-specific digitization
  // discrepancy is <0.081 square degrees and <0.75% of the same island.
  const covers=(p,point)=>capitalInsideCountry(point,{type:'Polygon',coordinates:p});
  const southPoints=[[142.733,46.965],[142.767,46.634]],northPoints=[[142.153,50.897],[142.963,53.589]];
  if(!withinBox(south,[141.5,45.7,144.5,50.2])||!withinBox(north,[141.4,50,144.1,54.6])||
    !southPoints.every(p=>covers(south,p)&&covers(later,p))||!northPoints.every(p=>covers(north,p)&&covers(later,p))||
    excluded(11915,20))return fail('island-anchors-or-northern-witness');
  const united=polygonClipping.union(south,north);
  if(united.length!==1||area(polygonClipping.intersection(south,north))>eps)return fail('not-one-contiguous-island');
  const difference=area(polygonClipping.difference(united,later))+area(polygonClipping.difference(later,...united));
  if(difference>Math.min(0.081,area(united)*0.0075))return fail('whole-island-temporal-witness');
  // Four source cells represent the ceded Kuril chain in this coarse atlas;
  // each is an exact component match, not a reconstruction of 18 islands.
  if(![16,17,18,19].every(part=>withinBox(ru[part],[149.3,45.5,156.6,51])&&componentHash(ru[part])===componentHash(nextJp[part+3])))return fail('kuril-component-witness');
  const moved=[{source:11882,target:11915,part:19,polygon:south},...[16,17,18,19].map(part=>({source:11915,target:11882,part,polygon:ru[part]}))];
  // Refuse the entire exchange rather than one half when any component is
  // already excluded, already owned in part, or overlaps a third polity.
  for(const move of moved){
   if(excluded(move.source,move.part))return fail('previously-excluded-component');
   const b=bbox(move.polygon);
   for(const [index,f] of features.entries()){
    if(index===move.source||f?.properties?.Type!=='POLITY'||f.properties.Name.startsWith('(')||f.properties.FromYear>year||f.properties.ToYear<year)continue;
    if(rawParts(f).some((p,part)=>!excluded(index,part)&&overlapBox(b,bbox(p))&&area(polygonClipping.intersection(move.polygon,p))>eps))return fail('recipient-or-third-polity-overlap:'+index);
   }
  }
  // A detached source cell east of Sakhalin (JP part 20) remains
  // unresolved; its footprint does not contain the historical Robben islet.
  // No assumption about an unidentified feature is hidden in the exchange.
  const decisions={
   11882:{group:'Россия — датированная передача',allowSourceOverlap:false,sources,
    reason:'Article I of the signed 1875 treaty transferred Japan’s Sakhalin rights to Russia. In 1876 transfer only the pinned main-island southern source component. The combined contemporary north and south match the subsequent whole-island outline within the explicitly bounded coastline discrepancy. A detached uncertain source cell remains unreviewed.',
    reasonRu:'По статье I договора 25 апреля / 7 мая 1875 г. права Японии на Сахалин перешли России. В карте 1876 г. перенесён только закреплённый южный компонент основного острова; совокупный северный и южный контуры согласуются со следующим цельным контуром в пределах ограниченного различия оцифровки берега. Отдельная неопознанная ячейка не проверена.'},
   11915:{group:'Россия — датированная передача',allowSourceOverlap:false,sources,
    reason:'Article II of the signed 1875 treaty transferred the 18 enumerated Kuril islands from Urup to Shumshu to Japan. In 1876 transfer only four existing source components exactly matching the successor 1877–79 Japanese outline; these coarse cells do not reconstruct every island or any present-day border.',
    reasonRu:'По статье II договора 25 апреля / 7 мая 1875 г. Россия уступила Японии 18 перечисленных Курильских островов от Урупа до Шумшу. В карте 1876 г. перенесены только четыре исходных компонента, точно совпадающие с японским контуром 1877–1879 гг.; это не реконструкция каждого острова и не вывод о современных границах.'}
  };
  return {exclusions:moved.map(m=>[m.source,m.source===11882?jp.length:ru.length,year,[m.part],decisions[m.source].reason,decisions[m.source].reasonRu,sources[0],year]),
   transfers:moved.map(({polygon,...m})=>({...m,from:year,to:year,decision:decisions[m.source]})),
   checks:moved.map(({polygon,...m})=>({...m,from:year,to:year,status:'transfer',witness:m.source===11882?11955:11959,...(m.source===11882?{islandSymmetricDifferenceSquareDegrees:difference,islandSymmetricDifferenceFraction:difference/area(united)}:{exactSuccessorComponent:m.part+3})}))};
 }catch(error){return fail('geometry-unverified:'+String(error));}
}
export function deriveRussianAnnexationTransfers(features,existingExclusions=[],routes=russianAnnexationRoutes){
 const exclusions=[],transfers=[],checks=[];
 const isPolity=f=>f?.properties?.Type==='POLITY'&&!f.properties.Name.startsWith('(');
 const active=(f,from,to)=>f.properties.FromYear<=from&&f.properties.ToYear>=to;
 const ringArea=r=>Math.abs(r.slice(1).reduce((a,p,i)=>a+r[i][0]*p[1]-p[0]*r[i][1],0))/2;
 const area=g=>g.reduce((a,p)=>a+ringArea(p[0])-p.slice(1).reduce((n,r)=>n+ringArea(r),0),0);
 const box=p=>p[0].reduce(([x,y,X,Y],[a,b])=>[Math.min(x,a),Math.min(y,b),Math.max(X,a),Math.max(Y,b)],[Infinity,Infinity,-Infinity,-Infinity]);
 const intersects=(a,b)=>a[0]<b[2]&&b[0]<a[2]&&a[1]<b[3]&&b[1]<a[3];
 const eps=1e-8;
 for(const r of routes){
  const indices=[r.source,r.target,r.witness],fs=indices.map(i=>features[i]);
  if(!fs.every((f,i)=>isPolity(f)&&f.properties.Name===r.names[i]&&sha256(JSON.stringify(f.geometry))===r.hashes[i])||
   !active(fs[0],r.from,r.to)||!active(fs[1],r.from,r.to)||fs[2].properties.FromYear<=r.to){
   checks.push({source:r.source,target:r.target,from:r.from,to:r.to,status:'source-mismatch'});continue;
  }
  const earlier=r.before===undefined?undefined:features[r.before];
  if(r.before!==undefined&&(!isPolity(earlier)||earlier.properties.Name!==r.names[1]||earlier.properties.ToYear>=r.from||sha256(JSON.stringify(earlier.geometry))!==r.beforeHash)){
   checks.push({source:r.source,target:r.target,from:r.from,to:r.to,status:'source-mismatch'});continue;
  }
  const donor=rawParts(fs[0]),receiver=rawParts(fs[1]),witness=rawParts(fs[2]);
  const excluded=(index,part,year)=>exclusionsFor(index,year,[...existingExclusions,...exclusions]).some(e=>e[3].includes(part));
  const neighbors=features.flatMap((f,i)=>isPolity(f)&&i!==r.source&&i!==r.target&&f.properties.FromYear<=r.to&&f.properties.ToYear>=r.from?rawParts(f).map((p,part)=>({i,f,p,part,b:box(p)})):[]);
  const decision={group:'Россия — датированная передача',allowSourceOverlap:true,reason:'Documented succession or restitution. Only an unchanged contemporary donor component with corroboration from the subsequent recipient outline and no competing contemporary land overlap is eligible. Boundary remains approximate.',reasonRu:r.reasonRu+' Точные границы не установлены.',sources:r.sources};
  for(let part=0;part<donor.length;part++){
   const p=donor[part],b=box(p);
   const polygon={type:'Polygon',coordinates:p};
   if(r.requiredAnchor&&!capitalInsideCountry(r.requiredAnchor,polygon)||r.box&&!withinBox(p,r.box)||r.blockedAnchors?.some(a=>capitalInsideCountry(a,polygon)))continue;
   try{
    const afterParts=witness.filter(q=>intersects(b,box(q)));
    const beforeParts=earlier?rawParts(earlier).filter(q=>intersects(b,box(q))):null;
    // Near-coincident edges are allowed only for a documented restitution
    // with BOTH time witnesses and an explicit, source-specific pair of caps.
    const cap=beforeParts&&r.maxWitnessEdgeArea>0&&r.maxWitnessEdgeFraction>0
     ?Math.min(r.maxWitnessEdgeArea,area([p])*r.maxWitnessEdgeFraction):eps;
    if(!afterParts.length||beforeParts?.length===0)continue;
    if(beforeParts&&cap>eps){
     const shared=polygonClipping.intersection(p,polygonClipping.union(...afterParts),polygonClipping.union(...beforeParts));
     if(!shared.length||area(polygonClipping.difference(p,shared))>cap)continue;
     if(!r.witnessAnchors?.length||!r.witnessAnchors.every(anchor=>capitalInsideCountry(anchor,{type:'MultiPolygon',coordinates:shared})))continue;
    }else{
     if(area(polygonClipping.difference(p,...afterParts))>eps)continue;
     if(beforeParts&&area(polygonClipping.difference(p,...beforeParts))>eps)continue;
    }
    // Do not move an already-excluded part or create an overlap with a third
    // sovereign footprint. Compare all years in the route.
    let safe=true,alreadyCovered=true,partiallyCovered=false;
    for(let year=r.from;year<=r.to;year++){
     if(excluded(r.source,part,year)){safe=false;break;}
     const current=receiver.filter((q,i)=>!excluded(r.target,i,year)&&intersects(b,box(q)));
     const residual=area(polygonClipping.difference(p,...current));
     if(residual>eps)alreadyCovered=false;
     else partiallyCovered=true;
     if(neighbors.some(n=>active(n.f,year,year)&&!excluded(n.i,n.part,year)&&intersects(b,n.b)&&area(polygonClipping.intersection(p,n.p))>eps)){safe=false;break;}
    }
    // A component covered in only some years must be split explicitly, not
    // transferred across an entire interval with a changing recipient mask.
    if(!safe||!alreadyCovered&&partiallyCovered)continue;
    exclusions.push([r.source,donor.length,r.from,[part],decision.reason,decision.reasonRu,decision.sources[0],r.to]);
    if(!alreadyCovered)transfers.push({source:r.source,target:r.target,part,from:r.from,to:r.to,decision});
    checks.push({source:r.source,target:r.target,part,from:r.from,to:r.to,status:alreadyCovered?'duplicate-excluded':'transfer'});
   }catch(error){
    checks.push({source:r.source,target:r.target,part,from:r.from,to:r.to,status:'geometry-unverified',reason:String(error)});
   }
  }
  if(!checks.some(c=>c.source===r.source&&c.from===r.from))checks.push({source:r.source,target:r.target,from:r.from,to:r.to,status:'no-safe-component'});
 }
 return {exclusions,transfers,checks};
}

export function deriveConfirmedOverlapExclusions(features,policies=confirmedOverlapPolicies){
 const all=[];
 const partsCache=new Map();
 const partHashes=index=>{
  if(!partsCache.has(index))partsCache.set(index,rawParts(features[index]).map(componentHash));
  return partsCache.get(index);
 };
 for(const policy of policies){
  const f=features[policy.index];
  if(!f||f.properties.Type!=='POLITY'||!policy.loser.test(f.properties.Name))continue;
  const lo=Math.max(f.properties.FromYear,policy.from),hi=Math.min(f.properties.ToYear,policy.to);
  if(lo>hi)continue;
  const parts=rawParts(f),eligible=parts.flatMap((polygon,part)=>policy.boxes.some(box=>withinBox(polygon,box))?[part]:[]);
  if(!eligible.length)continue;
  const counterparts=features.flatMap((other,index)=>index!==policy.index&&(policy.winnerIndex===undefined||index===policy.winnerIndex)&&other.properties.Type==='POLITY'&&!other.properties.Name.startsWith('(')&&policy.winner.test(other.properties.Name)&&other.properties.FromYear<=hi&&other.properties.ToYear>=lo?[index]:[]);
  const hash=partHashes(policy.index);
  const intervals=[];
  for(let year=lo;year<=hi;year++){
   const active=counterparts.filter(index=>features[index].properties.FromYear<=year&&features[index].properties.ToYear>=year);
   const matches=eligible.filter(part=>active.some(index=>{
    const excluded=new Set(exclusionsFor(index,year).flatMap(r=>r[3]));
    return partHashes(index).some((h,i)=>h===hash[part]&&!excluded.has(i));
   }));
   if(!matches.length)continue;
   const last=intervals.at(-1);if(last&&last.to+1===year&&JSON.stringify(last.parts)===JSON.stringify(matches))last.to=year;
   else intervals.push({from:year,to:year,parts:matches});
  }
  for(const span of intervals)all.push([policy.index,parts.length,span.from,span.parts,policy.reason,policy.ru,policy.source,span.to]);
 }
 return all;
}

const reviewedNames=[
 ['County of Savoy','Q1232887',1416,'Duchy of Savoy','Савойское герцогство','https://ladpe.fr/archives-turin-eng/'],
 ['Former Yugoslav Republic of Macedonia','Q221',2019,'Republic of North Macedonia','Республика Северная Македония','https://www.un.org/en/node/123222'],
 ["People's Republic of Angola",'Q916',1992,'Republic of Angola','Республика Ангола','https://ciam.gov.ao/ao/angola/constituicao'],
 ['Union of Myanmar','Q836',2011,'Republic of the Union of Myanmar','Республика Союз Мьянма',"https://www.un.org/en/about-us/member-states/myanmar"],
 ['Saint Kitts','Q204989',1983,'Saint Kitts and Nevis','Сент-Китс и Невис',COUNTRY_NAMES],
 ['Saint Vincent','Q757',1979,'Saint Vincent and the Grenadines','Сент-Винсент и Гренадины',COUNTRY_NAMES],
 ['Federated Republic of Germany','Q183',1991,'Federal Republic of Germany','Федеративная Республика Германия','https://www.bundestag.de/en/parliament/history/parliamentarism/frg_parliamentarism/frg_parliamentarism-200324'],
];
const polishFrontierTreaty='https://docs.historyrussia.org/ru/nodes/270546';
const polishExchangeTreaty='https://treaties.un.org/Pages/showDetails.aspx?objid=0800000280133e54';
const polish1952Constitution='https://eli.gov.pl/eli/DU/1952/232/ogl';
// Annual transition panels show year-end; the 1951 transfer was completed in November.
// Do not apply this post-exchange outline to 1945–1950.
const postwarPoland={index:13134,from:1951,name:"Polish People's Republic",
 nameRu:'Польская Народная Республика',iso:'POL',owners:[13124],
 referenceHash:'c11ef53596870c21450d4331cd1d4870d89fdf8e229ac63780e84de86cc6f108',
 ownerHash:'65bc904c17b3e1e3f889db1f64aa73336c86de0c805ddc6b011276494297ab1e',
 namesByYear:{1951:['Republic of Poland','Республика Польша'],1952:["Polish People's Republic",'Польская Народная Республика']},
 sources:[polishFrontierTreaty,polishExchangeTreaty,polish1952Constitution,'https://ipn.gov.pl/pl/historia-z-ipn/archiwum/219519,Ryszard-Sodel-Siekierka-na-kijek-Korekta-graniczna-z-1951-r.html'],
 note:'Обмен участками завершился 26 ноября 1951 г., поэтому показано положение на конец года. Конституция 22 июля 1952 г. закрепила название ПНР. Контур 1953 г. не переносится на 1945–1950 гг.'};
const muscatWitnessHash='78a9ad37fea351996f9f63f5e9938c04ea9a5c919f858a8fecbc7702e53ec58f';
// The two pinned Korean Empire outlines span the loss of external and then
// internal autonomy, followed by Japanese colonial administration in 1910.
// This review changes political attribution; no imported boundary is moved.
export const koreanAuthorityWitness=Object.freeze({name:'Korean Empire',qid:'Q28233',geometryId:'1e3b5a41511ad34f2fcc0cfcfe23372843a68ae5a92c24bb53665be33f7ebb78',rows:[[12241,1905,1907],[12277,1908,1910]],successor:12306});

// A colony must not retain an independent kingdom's identity after cession.
// This exact source row is the only drawable Fiji outline in 1874–1876.
// British aggregate row 11941 contains the same three topological components
// in 1877; keep the earlier territory drawable, not a sovereignty claim.
export const fijiCessionWitness=Object.freeze({index:11921,name:'Kingdom of Fiji',qid:'Q17515160',from:1873,to:1876,geometryId:'7abeae3765ad966ce190d7d7861e130c0f37e9e73a0c6cec76b3857de9c20ed6',cessionYear:1874,successor:11941});


const ukName=year=>year<1927?'United Kingdom of Great Britain and Ireland':'United Kingdom of Great Britain and Northern Ireland';
const GREEK_REGIMES='https://www.presidency.gr/en/mansion/history/';
const DENMARK_SEPARATION='https://www.kongehuset.dk/nyheder/1814-spillet-om-danmark-og-norge';
const KIEL_TREATY='https://www.stortinget.no/globalassets/pdf/grunnlovsjubileet/brosjyre-engelsk.pdf';
const EGYPT_UAR='https://history.state.gov/countries/egypt';
const FRENCH_CESSIONS='https://history.state.gov/milestones/1750-1775/treaty-of-paris';
const TANZANIA_UN='https://www.un.org/en/about-us/member-states/tanzania';
// Dated names for unchanged source identities; rules are restricted to the
// affected source name and Wikidata ID, not the modern spellings of neighbors.
// Source-row names are NOT the historical authority: this maps the background
// geometry for Tianjin, after the source's false KMT / Hongxian-year labels
// receive explicit corrections in historicalTitleCorrections.
export function tianjinReviewedSourceOwner(year){
 if(year<=1911)return 'Qing Dynasty'; // 1900–02: Qing sovereign background under international provisional city administration
 if(year>=1912&&year<=1915||year>=1930&&year<=1937||year>=1945&&year<=1946)return 'Republic of China';
 if(year===1916)return 'Empire of China'; // ROC restored March 22
 if(year>=1917&&year<=1929)return 'Kuomintang'; // 1917–27 is Beiyang-era ROC, NOT KMT rule of Tianjin
 if(year>=1938&&year<=1944)return 'Empire of Japan';
 return null;
}

export const historicalTitleCorrections=[
 ['Libyan Arab Republic','Q17435890',1977,1985,"Socialist People's Libyan Arab Jamahiriya",'Социалистическая Народная Ливийская Арабская Джамахирия','https://www.gov.uk/government/publications/country-names/timeline-of-country-name-changes-in-hmg-use-1919-to-present','The Jamahiriya title was adopted in 1977; the title with Great dates from 1986.','Название Джамахирия принято в 1977 г.; слово «Великая» вошло в название с 1986 г.'],
 ['Libyan Arab Republic','Q17435890',1986,2010,"Great Socialist People's Libyan Arab Jamahiriya",'Великая Социалистическая Народная Ливийская Арабская Джамахирия','https://www.gov.uk/government/publications/country-names/timeline-of-country-name-changes-in-hmg-use-1919-to-present','The full Jamahiriya title was used from 1986 until the 2011 change of government.','Полное название Джамахирии применялось с 1986 г. до смены власти в 2011 г.'],
 ['Libyan Arab Republic','Q17435890',2011,2013,'Libya','Ливия','https://ask.un.org/faq/92889','The United Nations uses Libya after recognition of the new representation in September 2011. The annual label does not reconstruct the shifting front lines.','После смены представительства в ООН в сентябре 2011 г. используется название «Ливия». Годовая карточка не восстанавливает менявшиеся линии фронта.'],
 ['Swedish Empire','Q215443',1721,1814,'Kingdom of Sweden','Королевство Швеция','https://www.prlib.ru/history/619530','The Peace of Nystad in 1721 ended the Great Northern War and the Baltic imperial period. This name correction does not certify the extent of remaining Swedish possessions or add Norway to the 1814 source outline.','Ништадтский мир 1721 г. завершил Северную войну и период шведского господства в восточной Прибалтике. Исправление названия не удостоверяет границы оставшихся владений и не добавляет Норвегию в исходный контур 1814 г.'],
 ['Helvetic Republic','Q206696',1803,1813,'Swiss Confederation (Act of Mediation)','Швейцарская конфедерация (Акт посредничества)','https://www.bar.admin.ch/en/the-history-of-the-federal-archives','The Helvetic Republic gave way to the Act of Mediation in 1803. The 1813 card still represents the Mediation era before the Restoration.','Гельветическая республика уступила место устройству по Акту посредничества в 1803 г. Карточка 1813 г. относится к периоду посредничества до Реставрации.'],
 ['Helvetic Republic','Q206696',1814,1814,'Swiss Confederation (Restoration)','Швейцарская конфедерация (Реставрация)','https://www.bar.admin.ch/en/the-history-of-the-federal-archives','1814 was a Restoration year, after the Act of Mediation and before the Federal Pact of 1815.','1814 г. относится к Реставрации: Акт посредничества уже прекратил действие, а Союзный договор 1815 г. ещё не вступил в силу.'],
 ['Republic of Florence','Q148540',1532,1568,'Duchy of Florence','Флорентийское герцогство','https://sias-archivi.cultura.gov.it/cgi-bin/pagina.pl?Chiave=82597&RicProgetto=as-firenze&TipoPag=prodente','The hereditary duchy replaced the republic in 1532. The source outline does not establish the date of the acquisition of Siena.','В 1532 г. республика сменилась наследственным герцогством. Исходный контур не датирует присоединение Сиены.'],
 ['Republic of Florence','Q148540',1569,1737,'Grand Duchy of Tuscany','Великое герцогство Тосканское','https://vive.cultura.gov.it/it/cosimo-i-de-medici','Cosimo I received the grand-ducal title in 1569. End of the Medici dynasty in 1737 did not restore the Florentine republic.','Козимо I получил титул великого герцога в 1569 г. Пресечение династии Медичи в 1737 г. не восстановило Флорентийскую республику.'],
 ['Russian Republic','Q139319',1918,1919,'Russian Government (White movement)','Российское правительство (Белое движение)','https://www.prlib.ru/section/2119876','The pinned revisions cover Omsk and Siberia, not Moscow or Petrograd. The label identifies the White governments based in Omsk from late 1918; the source outline does not establish continuous control over these places, or the front lines on a given day.','На исходных картах отмечены Омск и Сибирь, а не Москва и Петроград. Подпись относится к белым правительствам с центром в Омске с осени 1918 г. и не утверждает непрерывный контроль над всей заливкой или положение фронта на конкретный день.'],

 ['Principality of Bulgaria','Q815731',1908,1944,'Kingdom of Bulgaria','Царство Болгария','https://gov.bg/en/About-Bulgaria/HISTORY/tabsss1','Bulgaria proclaimed independence as a kingdom on 22 September 1908; the 1908 snapshot uses the successor title.','22 сентября 1908 г. Болгария провозгласила независимость как царство; годовая карточка 1908 г. использует новое название.'],
 ['Kingdom of Bulgaria','Q147909',1947,1947,"People's Republic of Bulgaria",'Народная Республика Болгария','https://www.parliament.bg/bg/18','Bulgaria was already a republic in 1947; the 1947 constitution names it the People’s Republic of Bulgaria.','В 1947 г. Болгария уже была республикой; Конституция 1947 г. закрепила название Народная Республика Болгария.'],
 ["Kuomintang","Q31113",1928,1929,"Republic of China (Nationalist government; source aggregate)","Китайская Республика (Националистическое правительство; исходный агрегат)","https://www.tandfonline.com/doi/abs/10.1080/02665433.2017.1408487","After the 1928 Northern Expedition the Nanjing Nationalist Government governed Tianjin, but the party itself was not a separate sovereign country. Exact frontlines of Chinese rival administrations are not established by the imported polygon.","После Северного похода 1928 года Тяньцзинь перешёл под Националистическое правительство Китайской Республики. Гоминьдан не был отдельной суверенной страной, а исходный контур не является картой фронтов."],
 ["Empire of China","Q175379",1916,1916,"Republic of China (Hongxian monarchy until 22 March)","Китайская Республика (монархия Хунсянь до 22 марта)","https://mainuat.chiculture.org.hk/en/photo-story/2348","The Hongxian monarchy was abolished on 22 March 1916. The source outlines cannot present the imperial regime as government of China for all of 1916.","Монархию Юань Шикая упразднили 22 марта 1916 года. Годовая карта обозначает переход власти, не правление императора весь год."],
 ["Kuomintang","Q31113",1917,1927,"Republic of China (Beiyang era; disputed source aggregate)","Китайская Республика (период Бэйян; спорный исходный агрегат)","https://pure.tudelft.nl/ws/files/142459867/9789463666503_WEB.pdf","The Kuomintang was a party and rival southern government, not the administration of Tianjin in 1917–1927. This broad source geometry is not a dated map of authority exercised by the Beiyang government throughout all of China.","Гоминьдан был партией и конкурентом Бэйянского правительства, но не городскими властями Тяньцзиня в 1917–1927 годах. Общий контур источника не доказывает единого контроля Бэйян над всей территорией Китая."],
 ["Samoa","Q683",1962,1996,"Western Samoa","Западное Самоа","https://history.state.gov/countries/samoa","The name Western Samoa remained until the act of July 1997.","До принятия закона в июле 1997 года независимое государство называлось Западное Самоа."],
 ["Independent State of Samoa","Q683",1962,1996,"Independent State of Western Samoa","Независимое Государство Западное Самоа","https://www.legislation.govt.nz/act/public/1961/0068/latest/whole.html","The independent state's constitutional name included Western Samoa until July 1997.","При независимости в 1962 году официальное название включало Западное Самоа."],
 ["Western Samoa","Q683",1997,2024,"Samoa","Самоа","https://history.state.gov/countries/samoa","The name changed from Western Samoa to Samoa in 1997.","Название Западное Самоа изменено на Самоа в июле 1997 года."],
 ["Republic of Cameroon","Q1009",1961,1971,"Federal Republic of Cameroon","Федеративная Республика Камерун","https://digitallibrary.un.org/record/860970/files/1961-E.pdf","Cameroon was a federation from 1 October 1961 until June 1972; the annual label reflects its year-end status.","Камерун стал федерацией 1 октября 1961 года. Для переходного года показан статус на конец года; исходный контур остаётся приближённым."],
 ["Republic of Cameroon","Q1009",1972,1983,"United Republic of Cameroon","Объединённая Республика Камерун","https://treaties.un.org/pages/HistoricalInfo.aspx","The 1972 unitary constitution led to the United Republic title until 1984.","Название Объединённая Республика Камерун действовало с 1972 по февраль 1984 года."],
 ["Federal Republic of Cameroon","Q1009",1972,1983,"United Republic of Cameroon","Объединённая Республика Камерун","https://www.archontology.org/nations/cameroon/01_polity.php","The federal name is obsolete after 2 June 1972.","Федеративная Республика преобразована в Объединённую в июне 1972 года."],
 ["United Republic of Cameroon","Q1009",1984,2024,"Republic of Cameroon","Республика Камерун","https://treaties.un.org/pages/HistoricalInfo.aspx","The country's name returned to Republic of Cameroon on 4 February 1984.","4 февраля 1984 года Камерун вновь стал называться Республикой Камерун."],
 ["Central African Republic","Q929",1977,1978,"Central African Empire","Центральноафриканская империя","https://research.un.org/en/unmembers/currentmembers","The Central African Empire existed from December 1976 to September 1979; these full calendar years were imperial.","Империя существовала с декабря 1976 до сентября 1979 года; 1977–1978 полные годы имперского режима."],
 ["Republic of the Congo","Q971",1970,1990,"People's Republic of the Congo","Народная Республика Конго","https://www.archontology.org/nations/congo_b/01_polity.php","The constitution of 31 December 1969 declared a People's Republic, which ended in June 1991.","Народная Республика Конго существовала с конца 1969 до июня 1991 года."],
 ["Republic of Congo","Q971",1970,1990,"People's Republic of the Congo","Народная Республика Конго","https://www.archontology.org/nations/congo_b/01_polity.php","The full state title was People's Republic of the Congo for these years.","Официальное название было Народная Республика Конго."],
 ["People's Republic of the Congo","Q971",1992,2024,"Republic of the Congo","Республика Конго","https://www.archontology.org/nations/congo_b/01_polity.php","The People's Republic title ceased in June 1991.","После отмены социалистического государственного названия в 1991 году страна стала Республикой Конго."],
 ["Turkey","Q43",2022,2024,"Türkiye","Турция","https://turkiye.un.org/en/184798-turkeys-name-changed-t%C3%BCrkiye","The United Nations accepted the new English name in 2022, not new borders.","В ООН новая англоязычная форма принята в 2022 году; границы не менялись."],
 ["Republic of Turkey","Q43",2022,2024,"Republic of Türkiye","Турецкая Республика","https://turkiye.un.org/en/184798-turkeys-name-changed-t%C3%BCrkiye","The formal English name changed at the UN in 2022.","Официальное название по-английски изменено в ООН в 2022 году."],
 ["Türkiye","Q43",1923,2021,"Turkey","Турция","https://turkiye.un.org/en/184798-turkeys-name-changed-t%C3%BCrkiye","Do not retroactively apply the UN English spelling adopted in 2022.","Не переносить английское название 2022 года на более ранние годы."],
 ["Republic of Türkiye","Q43",1923,2021,"Republic of Turkey","Турецкая Республика","https://turkiye.un.org/en/184798-turkeys-name-changed-t%C3%BCrkiye","The pre-2022 formal English name was Republic of Turkey.","До 2022 года международное официальное английское название было Republic of Turkey."],
 ["Republic of Cabo Verde","Q1011",1975,2012,"Republic of Cape Verde","Республика Кабо-Верде","https://www.un.org/en/about-us/member-states/cabo-verde","The UN accepted the Cabo Verde form in October 2013.","До октября 2013 года английское название в ООН было Republic of Cape Verde."],
 ["Cabo Verde","Q1011",1975,2012,"Cape Verde","Кабо-Верде","https://www.un.org/en/about-us/member-states/cabo-verde","The pre-2013 English short name was Cape Verde.","До октября 2013 года английская краткая форма была Cape Verde."],
 ["Republic of Cape Verde","Q1011",2013,2024,"Republic of Cabo Verde","Республика Кабо-Верде","https://www.un.org/en/about-us/member-states/cabo-verde","The UN accepted Republic of Cabo Verde in October 2013.","ООН приняла Republic of Cabo Verde в октябре 2013 года."],
 ["Cape Verde","Q1011",2013,2024,"Cabo Verde","Кабо-Верде","https://www.un.org/en/about-us/member-states/cabo-verde","The UN changed the English short name in 2013.","Английская краткая форма изменена в ООН в 2013 году."],
 ["Union of Myanmar","Q836",1948,1973,"Union of Burma","Бирманский Союз","https://www.un.org/en/about-us/member-states/myanmar","The independent country's English title was the Union of Burma.","В 1948 году государство называлось Union of Burma на английском языке."],
 ["Union of Myanmar","Q836",1974,1987,"Socialist Republic of the Union of Burma","Социалистическая Республика Бирманский Союз","https://press-files.anu.edu.au/downloads/press/n7424/html/protocols_politics.xhtml","The 1974 socialist constitutional title predates the 1988 coup.","Социалистическая республика 1974 года не называлась Union of Myanmar."],
 ["Union of Myanmar","Q836",1988,1988,"Union of Burma","Бирманский Союз","https://press-files.anu.edu.au/downloads/press/n7424/html/protocols_politics.xhtml","The interim English name reverted to Union of Burma in 1988.","В 1988 году название на английском было возвращено к Union of Burma."],
 ["Republic of the Union of Myanmar","Q836",1989,2010,"Union of Myanmar","Союз Мьянма","https://www.un.org/en/about-us/member-states/myanmar","Republic of the Union of Myanmar was adopted only in 2011.","Republic of the Union of Myanmar принято только 30 марта 2011 года."],
 // The conventional 1136 turning point is not an instantaneous constitutional
 // foundation. Give the earlier Novgorod source rows a neutral dated label,
 // and distinguish the attested change of princes in the transition year.
 ["Pskov Republic","Q317078",1285,1348,"Pskov Land (developing political autonomy)","Псковская земля (развитие политической самостоятельности)","https://www.drevnyaya.ru/vyp/2026_2/part_4.pdf","Pskov’s political autonomy developed gradually, particularly in the 1320s. The date and meaning of the so-called Bolotovo agreement remain debated; 1348 is a chronicle reference, not a proven date of the republic’s birth or territorial change. This clarification does not invalidate Pskov’s existing institutions.","Политическая самостоятельность Пскова развивалась постепенно, особенно в 1320-е гг. Дата и значение Болотовского соглашения дискуссионны; 1348 г. — дата летописного известия, а не установленная дата возникновения республики или изменения границ. Подпись не отрицает существовавшие псковские институты."],
 ["Principality of Smolensk","Q1483495",1395,1400,"Smolensk Land (Lithuanian administration of Smolensk from 1395; source outline)","Смоленская земля (Смоленск под властью Литвы с 1395 г.; исходный контур)","https://a-nevsky.ru/library/russkie-zemli-v-xiii-xiv-vekah-puti-politicheskogo-razvitiya3.html","Vytautas captured Smolensk and installed his governor in 1395; Yuri Svyatoslavich regained his throne in 1401. This chronology establishes the city’s administration, not the extent of the entire source outline. The independent polity attribution of this outline remains unverified.","Витовт занял Смоленск и поставил наместника в 1395 г.; Юрий Святославич вернул княжение в 1401 г. Хронология подтверждает власть в городе, но не принадлежность всей исходной заливки. Политическая атрибуция контура остаётся непроверенной."],
 ["Principality of Smolensk","Q1483495",1404,1406,"Smolensk Land (incorporation into the Grand Duchy of Lithuania in 1404; source outline)","Смоленская земля (включение в ВКЛ в 1404 г.; исходный контур)","https://www.pravenc.ru/text/2875431.html","The remaining principality was incorporated into the Grand Duchy of Lithuania in 1404, while the land retained some local autonomy. The candidate polygon is preserved as an unresolved source outline; it does not certify the border or a separate sovereign state in 1404–1406.","Остатки княжества вошли в состав Великого княжества Литовского в 1404 г., при сохранении местной автономии. Исходный контур остаётся непроверенным: он не удостоверяет границы или существование отдельного суверенного государства в 1404–1406 гг."],
 ["Grand Principality of Moscow","Q170770",1294,1327,"Principality of Moscow","Московское княжество","https://iriran.ru/sites/default/files/2022-06/Rus_k2021_.pdf","The early Moscow principality must be distinguished from the competing grand princely throne of Vladimir. Yuri Danilovich received the latter in 1317 and lost the khan’s patent in 1322; it was not a continuously held title of the Moscow house in this period. The source outline is not a map of all lands under each grand prince.","Раннее Московское княжество следует отличать от великого княжения Владимирского, за которое шла борьба. Юрий Данилович получил его в 1317 г. и лишился ханского ярлыка в 1322 г.; оно не было постоянно закреплено за московским домом в этот период. Исходный контур не отображает все владения каждого великого князя."],
 ["Principality of Rostov-Suzdal","Q83546",1157,1240,"Vladimir-Suzdal Land","Владимиро-Суздальская земля","https://www.pravenc.ru/text/2661836.html","When Andrei Bogolyubsky came to power in 1157, Vladimir-on-Klyazma became the principal political centre. Vladimir-Suzdal Land is the conventional historical name for this period. This terminology neither reconstructs the division into appanages nor implies uninterrupted control across the Mongol invasion.","После вокняжения Андрея Боголюбского в 1157 г. главным политическим центром стал Владимир-на-Клязьме. Владимиро-Суздальская земля — принятое историческое название этого периода. Уточнение подписи не восстанавливает границы уделов и не предполагает неизменность власти во время монгольского нашествия."],
 ["Kievan Rus'","Q1108445",1236,1240,"Taman area (unverified source attribution)","Район Тамани (историческая атрибуция исходного контура не установлена)","https://archaeolog.ru/media/books_2023/paromov_2023.pdf","The pinned outline in 1236–1240 is confined to the Taman area rather than a map of Rus’. Tmutarakan last appears in the Rus’ chronicles under 1094; archaeological research describes the changed regional political situation in the twelfth and thirteenth centuries. The outline does not establish Rus’ sovereignty in 1236–1240, and a replacement political border cannot be inferred.","Исходный контур 1236–1240 гг. локализован в районе Тамани, а не представляет карту Руси. Последнее известие о Тмутаракани в русских летописях относится к 1094 г.; археологические исследования показывают изменение политической обстановки края в XII–XIII вв. Контур не удостоверяет власть Руси в 1236–1240 гг.; новая граница из этих данных не выводится."],
 ["Galicia-Volhynia","Q239502",1340,1351,"Galician-Volhynian Lands (succession struggle)","Галицко-Волынские земли (борьба за наследство)","https://publications.hse.ru/pubs/share/direct/306054036.pdf","The death of Yuri-Boleslav in 1340 was followed by the dissolution of the unity of Galicia and Volhynia and contested succession. The unchanged source outline does not establish a single ruler or the precise extent of Polish and Lithuanian control during this period.","После смерти Юрия-Болеслава в 1340 г. прежнее единство Галицкой и Волынской земель распалось, началась борьба за наследство. Неизменившийся исходный контур не удостоверяет единую власть либо точные пределы польских и литовских владений в этот период."],
 ["Principality of Galicia-Volhynia","Q239502",1206,1237,"Galician-Volhynian Lands (struggle for reunification)","Галицко-Волынские земли (борьба за объединение)","https://www.pravenc.ru/text/161541.html","After Roman Mstislavich died in 1205, control over Galicia and Volhynia was repeatedly contested. Daniel brought Volhynia together in the 1220s; his lasting return to Galicia is dated to late 1238 or early 1239. The source outline does not establish a single government during the intervening struggle or reconstruct the exact territories of the rival rulers.","После гибели Романа Мстиславича в 1205 г. власть над Галичем и Волынью неоднократно оспаривалась. Даниил объединил Волынь в 1220-е гг.; его окончательное возвращение в Галич относится к концу 1238 или началу 1239 г. Исходный контур не свидетельствует о единой власти в период борьбы и не восстанавливает точных границ владений соперников."],
 ['Novgorod Republic','Q151536',1056,1135,'Novgorod Land (formation of republican institutions)','Новгородская земля (становление республиканского строя)','https://publications.hse.ru/articles/811778062','Republican institutions in Novgorod developed gradually before and after the conventional turning point of 1136. The earlier source outline is labelled as the Novgorod land, not as proof of a fully established republic or exact medieval borders.','Республиканские институты Новгорода складывались постепенно, до и после условного рубежа 1136 г. Ранний контур обозначен как Новгородская земля; он не доказывает ни завершённое республиканское устройство, ни точные средневековые границы.'],
 ['Novgorod Republic','Q151536',1136,1136,'Novgorod Land (1136 change of princes)','Новгородская земля (смена князя в 1136 г.)','https://chronicles.spbiiran.ru/?keys=&mode=1&tags=1136','The Novgorod First Chronicle records Vsevolod Mstislavich detained on 28 May, released from the city on 15 July, and Sviatoslav Olgovich arriving on 19 July 1136. This is a conventional milestone in the formation of the republic, not proof of an instantaneous constitutional or territorial change.','Новгородская первая летопись сообщает о заключении Всеволода Мстиславича 28 мая, отпуске из города 15 июля и прибытии Святослава Ольговича 19 июля 1136 г. Это условная веха становления республики, а не доказательство одномоментного изменения государственного устройства или границ.'],
 ['Ryazan','Q269109',1453,1519,'Grand Principality of Ryazan','Рязанское великое княжество','https://bigenc.ru/c/riazanskoe-kniazhestvo-094c6a','The source name refers to the grand principality, not the city. Political dependence on Moscow increased during this period; this title does not certify the imported borders or uninterrupted sovereignty.','Исходное название относится к великому княжеству, а не к городу. В этот период усиливалась зависимость от Москвы; подпись не удостоверяет границы контура и непрерывную самостоятельность.'],
 ['Ryazan','Q269109',1520,1520,'Grand Principality of Ryazan (transition to Moscow rule)','Рязанское великое княжество (переход под власть Москвы)','https://bigenc.ru/c/riazanskoe-kniazhestvo-094c6a','The prince was placed under arrest in Moscow and a Muscovite governor was sent to Pereyaslavl-Ryazansky in 1520. The remaining political independence ended in 1521. The source outline is not a map of the transition of individual estates.','В 1520 г. князь был арестован в Москве, а в Переяславль-Рязанский направлен московский наместник. Остатки политической самостоятельности ликвидированы в 1521 г. Исходный контур не датирует переход отдельных владений.'],
 ['Kingdom of Italy','Q172579',568,773,'Kingdom of the Lombards','Лангобардское королевство','https://www.treccani.it/enciclopedia/longobardi_%28Enciclopedia-machiavelliana%29/','The pre-774 polity is the Lombard kingdom; Charlemagne conquered it in 774. The shared source identifier also occurs for later medieval Italy, which is not renamed.','До завоевания Карлом Великим в 774 году это Лангобардское королевство. Более поздние записи Итальянского королевства не переименованы.'],
 ['Antigua and Barbuda','Q781',1967,1980,'Antigua (associated state)','Антигуа (ассоциированное государство)','https://www.legislation.gov.uk/ukpga/1967/4','Antigua was an associated state of the United Kingdom; independent Antigua and Barbuda dates from 1981.','Антигуа имела статус ассоциированного с Великобританией государства; независимое государство Антигуа и Барбуда образовано в 1981 году.'],
 ['Sri Lanka','Q854',1948,1971,'Ceylon','Цейлон',COUNTRY_NAMES,'Sri Lanka replaced Ceylon in 1972.','Название Шри-Ланка принято в 1972 году.'],
 ['Eswatini','Q1050',1968,2017,'Kingdom of Swaziland','Королевство Свазиленд',COUNTRY_NAMES,'Swaziland was renamed Eswatini in 2018.','Свазиленд переименован в Эсватини в 2018 году.'],
 ['Republic of Poland','Q36',1952,1988,"Polish People's Republic",'Польская Народная Республика','https://eng.ipn.gov.pl/en/brief-history-of-poland','The 1952 constitution introduced the Polish People’s Republic; the Republic of Poland name was restored in December 1989.','Конституция 1952 года ввела название ПНР; название Республика Польша восстановлено в декабре 1989 года.'],
 ['Socialist Republic of Romania','Q842794',1948,1964,"People's Republic of Romania",'Румынская Народная Республика','https://legislatie.just.ro/Public/DetaliiDocumentAfis/14938','The Socialist Republic title dates from the constitution of 21 August 1965.','Название Социалистическая Республика Румыния установлено конституцией 21 августа 1965 года.'],
 ['Federal Republic of Somalia','Q1045',1960,1968,'Somali Republic','Сомалийская Республика','https://somalia.un.org/sites/default/files/2019-09/The%20UN%20in%20SOMALIA%20Yearbook%202014.pdf','The Somali Republic was formed on 1 July 1960.','Сомалийская Республика образована 1 июля 1960 года.'],
 ['Federal Republic of Somalia','Q1045',1969,1990,'Somali Democratic Republic','Сомалийская Демократическая Республика','https://somaliembassy.se/history/','The military government proclaimed the Somali Democratic Republic in 1969.','В 1969 году провозглашена Сомалийская Демократическая Республика.'],
 ['Federal Republic of Somalia','Q1045',1991,2011,'Somalia','Сомали','https://senate.gov.so/historical-background/?lang=en','The federal constitution dates from 2012; this neutral name does not imply unified effective control during civil war.','Федеральная конституция принята в 2012 году; нейтральное название не означает единого фактического контроля во время гражданской войны.'],
 ['Democratic Republic of the Congo','Q974',1960,1963,'Republic of the Congo (Léopoldville)','Республика Конго (Леопольдвиль)','https://www.un.org/dppa/decolonization/en/history/former-trust-and-nsgts','At UN admission the state was the Republic of the Congo (Léopoldville); the DRC title dates from 1964.','При вступлении в ООН государство называлось Республика Конго (Леопольдвиль); название ДР Конго принято в 1964 году.'],
 ['Democratic Republic of the Congo','Q974',1971,1996,'Republic of Zaire','Республика Заир','https://www.un.org/sites/un2.un.org/files/achieving_our_common_humanity.pdf','The Republic of Zaire title was used from 27 October 1971 until 17 May 1997.','Название Республика Заир использовалось с 27 октября 1971 до 17 мая 1997 года.'],
 // The English/diplomatic name changed in 1939, reverted in 1945, and
 // returned to Thailand in 1949. These title rules do not edit wartime borders.
 ['Kingdom of Thailand','Q869',1932,1938,'Kingdom of Siam','Королевство Сиам','https://qdl.qa/en/archive/81055/vdc_100023731158.0x00003e','The Siamese name preceded the Council of Ministers notification of 24 June 1939, which introduced the Thailand designation in official usage. The 1932 constitutional monarchy retained the Kingdom of Siam title. No historical frontier or regime-control geometry is inferred from this label.','До постановления Совета министров 24 июня 1939 г., введшего название Таиланд в официальное употребление, использовалось название Сиам. Конституционная монархия 1932 г. сохраняла название Королевство Сиам. Подпись не восстанавливает исторические границы или пределы власти.'],
 ['Kingdom of Thailand','Q869',1945,1948,'Siam (international name)','Сиам (международное название)','https://history.state.gov/historicaldocuments/frus1945v06/ch13','The Siamese diplomatic notification of 10 September 1945 states that the international Siam designation returned on 7 September. The UN was informed of the change to Thailand on 11 May 1949. Annual labels use Siam for 1945–1948; this does not assert a change in the Thai-language autonym or determine wartime territorial settlements.','Дипломатическое уведомление от 10 сентября 1945 г. фиксирует восстановление международного названия Сиам с 7 сентября. ООН уведомили о возвращении названия Таиланд 11 мая 1949 г. Годовые подписи 1945–1948 гг. используют Сиам; это не утверждение о смене самоназвания на тайском языке или послевоенных границах.'],
 ['Kingdom of Cambodia','Q424',1970,1974,'Khmer Republic','Кхмерская Республика','https://legal.un.org/avl/ha/abunac/abunac.html','The monarchy was replaced by the Khmer Republic in 1970; the Khmer Rouge seized Phnom Penh in April 1975.','В 1970 году монархию сменила Кхмерская Республика; в апреле 1975 года власть в Пномпене захватили красные кхмеры.'],
 ['Kingdom of Cambodia','Q424',1975,1975,'Cambodia (Khmer Rouge government)','Камбоджа (правительство красных кхмеров)','https://legal.un.org/avl/ha/abunac/abunac.html','Khmer Rouge rule began in April 1975; Democratic Kampuchea was formally named in 1976.','Правление красных кхмеров началось в апреле 1975 года; название Демократическая Кампучия официально принято в 1976 году.'],
 // The source preserves the 1979 government’s name until 1995. Correct only its
 // dated label, not sovereignty, civil-war control, identity or the imported outline.
 ["People's Republic of Kampuchea","Q867778",1989,1990,"State of Cambodia (government; source outline)","Государство Камбоджа (правительство; исходный контур)","https://cambodia.ohchr.org/sites/default/files/Treaty-report/State%20Report%20CERD.C.KHM_.8-13_15062009E.pdf#page=6","Cambodia's official CERD report records the 1989 change from the People's Republic of Kampuchea to the State of Cambodia. This is the Phnom Penh government's title, not a reconstruction of rival administrations, international representation or effective control.","В государственном докладе Камбоджи по КЛРД зафиксирована смена названия Народной Республики Кампучия на Государство Камбоджа в 1989 г. Это название правительства в Пномпене, а не реконструкция соперничающих администраций, международного представительства или фактического контроля."],
 ["People's Republic of Kampuchea","Q867778",1991,1992,"State of Cambodia (transitional settlement; source outline)","Государство Камбоджа (переходное урегулирование; исходный контур)","https://treaties.un.org/doc/publication/unts/volume%201663/v1663.pdf#page=48","Under the Paris settlement of 23 October 1991, the Supreme National Council represented the sovereignty and unity of Cambodia in the transitional period; the former People's Republic's title was State of Cambodia. This retained outline is not a map of the UN mandate or the authorities' effective territory.","По Парижскому урегулированию 23 октября 1991 г. в переходный период суверенитет и единство Камбоджи представлял Высший национальный совет; прежняя Народная Республика называлась Государством Камбоджа. Сохранённый контур не является картой мандата ООН или фактической власти отдельных администраций."],
 ["People's Republic of Kampuchea","Q867778",1993,1995,"Kingdom of Cambodia","Королевство Камбоджа","https://cambodia.ohchr.org/sites/default/files/Treaty-report/State%20Report%20CERD.C.KHM_.8-13_15062009E.pdf#page=6","The 1993 constitution took effect on 24 September and restored constitutional monarchy. The annual label uses the successor state title in 1993–1995; the inherited source polygon and its candidate status do not establish borders or continuous governmental control during the conflict.","Конституция вступила в силу 24 сентября 1993 г. и восстановила конституционную монархию. Годовые подписи 1993–1995 гг. используют название государства-преемника; сохранённый исходный контур и статус кандидата не удостоверяют границ или непрерывной власти правительства в ходе конфликта."],
 ['Papua New Guinea','Q691',1949,1971,'Territory of Papua and New Guinea (Australian administration)','Территория Папуа и Новая Гвинея (австралийское управление)','https://www.awm.gov.au/collection/PL384','The combined territory formed in 1949 under Australian administration, not as an independent country.','Объединённая территория образована в 1949 году под управлением Австралии, а не как независимое государство.'],
 ['Papua New Guinea','Q691',1972,1972,'Papua New Guinea (Australian administration)','Папуа — Новая Гвинея (австралийское управление)','https://www.dfat.gov.au/geo/papua-new-guinea/papua-new-guinea-country-brief','The territory was renamed Papua New Guinea in 1972; self-government followed in 1973.','В 1972 году территория переименована в Папуа — Новая Гвинея; самоуправление получено в 1973 году.'],
 ['Papua New Guinea','Q691',1973,1974,'Papua New Guinea (self-governing territory)','Папуа — Новая Гвинея (самоуправляемая территория)','https://www.naa.gov.au/help-your-research/fact-sheets/independence-papua-new-guinea','Self-government began on 1 December 1973; independence followed on 16 September 1975.','Самоуправление получено 1 декабря 1973 года, независимость — 16 сентября 1975 года.'],
 // Russia and the adjacent Eurasian/world chronology: only verified names; source geometry remains candidate.
 ["Serbia-Montenegro","Q37024",1992,2002,"Federal Republic of Yugoslavia","Союзная Республика Югославия","https://unterm.un.org/unterm2/en/view/unhq/0b3c64ba-d186-4140-be0d-bea8bf803d76","The two-member federation was founded in 1992 and took the name Serbia and Montenegro on 4 February 2003. The 1992 annual outline does not reconstruct the preceding dissolution or certify its frontiers.","Союзная Республика Югославия образовалась в 1992 г.; название «Сербия и Черногория» принято 4 февраля 2003 г. Годовой контур 1992 г. не восстанавливает предшествовавший распад СФРЮ и не удостоверяет границы."],
 ["Czech Republic","Q213",1992,1992,"Czech Republic (constituent republic of Czechoslovakia)","Чешская Республика (в составе ЧСФР)","https://www.psp.cz/docs/laws/1992/542.html","Constitutional Act No. 542/1992 terminated the Czech and Slovak Federal Republic at the end of 31 December 1992. The separate source outline is a constituent republic, not evidence that the federal state had already dissolved.","По конституционному закону № 542/1992 ЧСФР прекратила существование по окончании 31 декабря 1992 г. Отдельный контур источника относится к республике в составе федерации, а не свидетельствует о досрочном распаде."],
 ["Slovakia","Q33946",1992,1992,"Slovak Republic (constituent republic of Czechoslovakia)","Словацкая Республика (в составе ЧСФР)","https://www.slov-lex.sk/ezbierky/pravne-predpisy/SK/ZZ/1992/542/","Constitutional Act No. 542/1992 terminated the federation at the end of 31 December 1992. This label does not promote the separate source outline to an independent state before 1993.","Конституционный закон № 542/1992 прекратил существование ЧСФР по окончании 31 декабря 1992 г. Отдельный исходный контур не означает существование независимого государства до 1993 г."],
 ["Turkish Republic of Northern Cyprus","Q23681",1976,1982,"Turkish Federated State of Cyprus (declared administration)","Турецкое федеративное государство Кипра (самопровозглашённая администрация)","https://digitallibrary.un.org/record/93485/files/S_RES_367%281975%29-EN.pdf","The Turkish Cypriot administration declared a federated state in 1975. The separate declaration in the name of the Turkish Republic of Northern Cyprus dates to 15 November 1983 (Security Council resolution 541). This name correction does not recognize sovereignty or define the ceasefire line.","Турко-кипрская администрация объявила федеративное государство в 1975 г. Декларация под названием «Турецкая Республика Северного Кипра» датируется 15 ноября 1983 г. (резолюция СБ ООН 541). Правка названия не означает признания суверенитета и не восстанавливает линию прекращения огня."],
 ["Islamic Republic of Pakistan","Q843",1962,1963,"Republic of Pakistan","Республика Пакистан","https://molaw.gov.pk/SiteImage/Misc/files/Collections/1964.pdf#page=3","The 1962 constitution used Republic of Pakistan. First Amendment Act, despite its 1963 short title, received assent on 10 January 1964 and restored Islamic Republic of Pakistan immediately. The 1962 label refers to the constitution of that year, not a reconstruction of transitional government.","Конституция 1962 г. установила название «Республика Пакистан». Первая поправка, несмотря на 1963 г. в её названии, получила санкцию 10 января 1964 г. и сразу восстановила название «Исламская Республика Пакистан». Подпись 1962 г. отражает новую конституцию, не реконструкцию переходной власти."],
 ["Islamic Republic of Pakistan","Q843",1947,1955,"Pakistan (independent dominion)","Пакистан (независимый доминион)","https://www.legislation.gov.uk/ukpga/Geo6/10-11/30/section/1/enacted","The Indian Independence Act established separate independent dominions in 1947; the first Pakistani constitution established the Islamic Republic in 1956. The 1947 outline does not reconstruct the partition as it developed during that year.","Акт о независимости Индии 1947 г. учредил два независимых доминиона; первая конституция Пакистана закрепила название Исламской Республики в 1956 г. Контур 1947 г. не восстанавливает все этапы раздела в этом году."],
 ["Republic of India","Q668",1947,1949,"India (independent dominion)","Индия (независимый доминион)","https://www.legislation.gov.uk/ukpga/Geo6/10-11/30/section/1/enacted","India became an independent dominion in 1947 and a republic when its new constitution took effect on 26 January 1950. These annual source outlines are not a certification of the partition or the accession of princely states.","В 1947 г. Индия стала независимым доминионом, а республикой — после вступления в силу Конституции 26 января 1950 г. Исходные контуры не удостоверяют ход раздела и присоединения княжеств."],
 ["Kingdom of Romania","Q203493",1947,1947,"Romania (transition to the People's Republic on 30 December)","Румыния (переход к народной республике 30 декабря)","https://mfinante.gov.ro/static/10/Mfp/prezentare/Albumministridefinante1859-2023_iunie2023.pdf#page=160","The monarchy was abolished on 30 December 1947. The annual map cannot determine the day of its territorial snapshot; the label distinguishes the late-year constitutional transition, not monarchy or republic throughout the entire year.","Монархия упразднена 30 декабря 1947 г. День исходного годового территориального среза неизвестен; подпись фиксирует переход в конце года, не объявляя всю Румынию республикой либо монархией на протяжении всего 1947 г."],
 ["Hungarian Republic","Q28",1920,1943,"Kingdom of Hungary (regency)","Венгерское королевство (регентство)","https://net.jogtar.hu/ezer-ev-torveny?docid=92000001.TV","Act I of 1920 restored constitutional government; Miklós Horthy was elected Regent on 1 March 1920. The crown remained without a reigning monarch. The 1920 annual label identifies the restored kingdom; neither its exact borders nor the earlier revolutionary regimes are reconstructed.","Закон I 1920 г. восстановил конституционный строй; 1 марта 1920 г. Миклош Хорти избран регентом. Королевство существовало без правящего монарха. Подпись годовой карты 1920 г. относится к восстановленному королевству, не восстанавливает его точных границ и предшествующих революционных режимов."],
 ["Pahlavi Dynasty","Q207991",1924,1924,"Qajar Iran (Reza Khan as prime minister)","Каджарский Иран (Реза-хан — глава правительства)","https://www.iranicaonline.org/articles/ahmad-shah-qajar-1909-1925-the-seventh-and-last-ruler-of-the-qajar-dynasty/","Ahmad Shah was the Qajar sovereign until deposition in 1925, although Reza Khan already headed the government. This 1924 label does not change the outline or deny Reza Khan's political dominance.","Ахмад-шах оставался каджарским монархом до низложения в 1925 г., хотя правительство уже возглавлял Реза-хан. Исправление названия в 1924 г. не меняет контур и не отрицает политического преобладания Реза-хана."],
 ["Republics of the Soviet Union","Q236036",1920,1921,"Soviet republics before the formation of the USSR (source aggregate)","Советские республики до образования СССР (сводный контур источника)","https://www.prlib.ru/node/1417130","The Declaration and Treaty establishing the USSR were adopted on 30 December 1922. The earlier combined source polygon is not proof of a single union state, its membership, or the territorial reach of Soviet governments.","Декларация и Договор об образовании СССР приняты 30 декабря 1922 г. Более ранний сводный контур источника не доказывает существование единого союзного государства, его состав или пределы власти советских правительств."],
 ["Kingdom of Lithuania","Q1656775",1920,1939,"Republic of Lithuania","Литовская Республика","https://www.lrs.lt/sip/portal.show?p_k=2&p_r=35549","The Constituent Seimas proclaimed a democratic republic on 15 May 1920. The source polity continues on the map under the title of the republic, not a kingdom; the outline and any contested territorial changes remain unverified.","Учредительный сейм провозгласил демократическую республику 15 мая 1920 г. Исходной политии дана республиканская подпись вместо королевской; контур и отдельные спорные территориальные изменения этой правкой не удостоверены."],
 ["Kingdom of Lithuania","Q1656775",1919,1919,"Lithuanian State (provisional institutions)","Литовское государство (временное устройство)","https://www6.lrs.lt/kronikos/pdf/j52c-51as-uijrF31754Lithuanian_Parliamentary_Mirror_No%204.pdf#page=10","The Council withdrew its July 1918 resolution on monarchy on 2 November 1918; the future constitutional form was left to the Constituent Seimas. The 1919 source polygon is not assigned to a kingdom or used to certify control in the independence wars.","Государственный совет отменил июльское решение о монархии 2 ноября 1918 г.; окончательное устройство предстояло определить Учредительному сейму. Исходный контур 1919 г. не объявляется королевством или доказательством контроля во время войн за независимость."],
 ["German Empire","Q43287",1919,1919,"German Republic (Weimar period)","Германская республика (Веймарский период)","https://www.bundestag.de/en/parliament/history/parliamentarism/empire","The monarchy fell in November 1918 and Germany was a republic in 1919. The source identifier and polygon are retained, and this name correction does not establish the postwar frontier date.","Монархия пала в ноябре 1918 г., и в 1919 г. Германия была республикой. Исходный идентификатор и контур сохраняются; правка названия не определяет дату послевоенной границы."],
];
// Annual labels use the successor in the transition year; no new cartographic
// boundary is inferred from a dynastic succession. All raw fields survive.
const delhiTransitions=[{old:'Mamluk Dynasty',next:'Khalji Dynasty',qid:'Q919071',ru:'Династия Хильджи',from:1290,to:1293},{old:'Khalji Dynasty',next:'Tughlaq Dynasty',qid:'Q1124402',ru:'Династия Туглаков',from:1320,to:1325},{old:'Tughlaq Dynasty',next:'Sayyid Dynasty',qid:'Q1331421',ru:'Династия Сайидов',from:1414,to:1450},{old:'Sayyid Dynasty',next:'Lodi Dynasty',qid:'Q11709',ru:'Династия Лоди',from:1451,to:1452}];
export function editorialSegments(base,derived=[]){
 const out=[];
 // Split only at an applicable correction boundary, never drop original years.
 const cuts=new Set([base.from,base.to+1]);
 const delhi=base.sourceSeshatId==='in_delhi_sultanate'&&(base.role==='composite'||base.memberOf.includes('(Delhi Sultanate)'));
 if(delhi)for(const t of delhiTransitions)if(t.from<=base.to&&t.to>=base.from){cuts.add(Math.max(base.from,t.from));cuts.add(Math.min(base.to,t.to)+1)}
 const spring=chinaGroupTransition.has(base.sourceIndex)&&base.memberOf.includes('(Spring and Autumn States)')&&base.from<=-480&&base.to>=-480;
 if(spring)cuts.add(-480);
 const cut=year=>{if(year===0)year=1;if(base.from<year&&year<=base.to)cuts.add(year)};
 for(const year of easternGeorgiaCuts(base))cut(year);
 for(const year of kazakhChronologyCuts(base))cut(year);
 for(const boundary of zanzibarChronologyCuts(base))cut(boundary);
 for(const boundary of nogaiChronologyCuts(base))cut(boundary);
 for(const rule of [...componentExclusions,...derived])if(rule[0]===base.sourceIndex){cut(rule[2]);if(rule[7]!==undefined)cut(rule[7]+1)}
 if([9410,9438,9441,9450].includes(base.sourceIndex))cut(1707);
 if([4739,4734].includes(base.sourceIndex)){cut(1111);cut(1144)}
 if([4776,4821,4874,4898,4880,4915].includes(base.sourceIndex)){cut(1126);cut(1152)}
 if([3863,3963].includes(base.sourceIndex))for(const year of Object.values(SONG_ENDS))cut(year);
 if(songAnnexations.some(([source])=>source===base.sourceIndex))cut(songAnnexations.find(([source])=>source===base.sourceIndex)[2]);
 if([4524,4600,4641,4705,4744].includes(base.sourceIndex))for(const year of [1077,1092,1094,1111,1116])cut(year);
 if(base.sourceIndex===9759||FRENCH_INDIA_GROUPS.includes(base.sourceIndex)||base.sourceIndex===10351)for(const y of [1791,1793])cut(y);
 if(base.sourceIndex===12755)cut(1940);
 if([13129,13137].includes(base.sourceIndex))cut(1954);
 if(base.sourceIndex===8663)cut(1622);
 if([6924,7269].includes(base.sourceIndex))cut(1459);
 if([...DUTCH_HOLLAND_GROUPS,...DUTCH_HOLLAND_METRO,...DUTCH_HOLLAND_COLONIES].includes(base.sourceIndex))for(const y of [1807,1811])cut(y);
 if(base.sourceIndex===7187){cut(1454);cut(1462)}
 for(const boundary of siberianChronologyCuts(base))cut(boundary);
 for(const boundary of crimeanChronologyCuts(base))cut(boundary);
 for(const boundary of kazanChronologyCuts(base))cut(boundary);
 for(const boundary of kalmykChronologyCuts(base))cut(boundary);
 if(base.role==='polity'&&base.sourceName==='Sultanate of Malacca')cut(1529);
 if(base.role==='polity'&&base.sourceName==='Golden Horde'){cut(1466);cut(1502)}
 // These are sovereignty/administration chronologies, not reconstructed
 // historical boundary lines; yearly snapshots must expose transitions.
 if(base.role==='polity'&&base.sourceName==='Montenegro')
  for(const year of [1878,1879,1880,1881,1910,1911,1912,1913,1914,1915])cut(year);
 if(base.role==='polity'&&base.sourceName==='Kingdom of Sardinia')
  for(const year of [1798,1799,1800,1801,1814,1815,1816,1860,1861])cut(year);
 if(base.role==='polity'&&base.sourceName==='Ottoman Empire')
  for(const year of [1878,1879,1881,1882,1883,1898,1899,1908,1909,1912,1913,1914,1915])cut(year);

 // A chronological source label must not resurrect Papal sovereignty during
 // the Roman Republics or Napoleon's annexation; year-boundary transitions
 // have a separate warning and never imply a year-round uniform ruler.
 if(base.role==='polity'&&base.sourceName==='Papal States')
  for(const year of [1791,1797,1798,1799,1800,1801,1808,1809,1810,1814,1815,1849,1850,1859,1860,1861,1870,1871])cut(year);
 // Distinguish the Mạc seizure in 1527, the restored Lê from 1533,
 // the Trịnh/Nguyễn division and the Tây Sơn–Nguyễn civil war.
 if(base.role==='polity'&&base.sourceName==='Đại Việt')
  for(const boundary of [1527,1533,1600,1787,1802])cut(boundary);
 // A post-collapse archaeological settlement is not an extant political state.
 if(base.role==='polity'&&base.sourceName==='Teotihuacan'){cut(550);cut(651);}
 if(base.sourceIndex===13313){cut(1973);cut(1976)}
 if(base.sourceIndex===12910)cut(1944);
 for(const boundary of yugoslaviaChronologyCuts(base))cut(boundary);
 if(base.components.includes('County of Savoy'))cut(1416);
 for(const boundary of haitiChronologyCuts(base))cut(boundary);
 for(const boundary of colombiaChronologyCuts(base))cut(boundary);
 for(const boundary of cubaChronologyCuts(base))cut(boundary);
 const british=base.sourceName==='Kingdom of Great Britain'&&base.sourceWikidata==='Q23666';
 const britishComponent=base.components.includes('Kingdom of Great Britain');
 if(british||britishComponent){cut(1801);cut(1927)}
 if(british){cut(1900);cut(2000);cut(2024)}
 for(const [name,qid,year] of reviewedNames)if(base.sourceName===name&&base.sourceWikidata===qid)cut(year);
 if(base.sourceName==='First Hellenic Republic'&&base.sourceWikidata==='Q528546'){cut(1832);cut(1924);cut(1935)}
 if(base.sourceName==='Denmark-Norway'&&base.sourceWikidata==='Q62651')cut(1814);
 if(base.role==='polity'&&base.sourceName==='Greenland')for(const y of [1721,1901,1917,1933])cut(y);
 if(base.role==='polity'&&base.sourceName==='Estonia')for(const y of [1920,1940])cut(y);
 if(base.role==='polity'&&['Union of Soviet Socialist Republics','Soviet Union','USSR'].includes(base.sourceName))cut(1991);
 if(base.role==='polity'&&base.sourceName==='Russian Empire')for(const y of [1809,1815,1917])cut(y);
 if(base.role==='polity'&&['Finland','Republic of Finland','Grand Duchy of Finland'].includes(base.sourceName))
  for(const y of [1809,1917,1918,1920,1921,1939,1940,1941,1944,1945,1947])cut(y);
 if(base.role==='polity'&&['Paraguay','Bolivia'].includes(base.sourceName))for(const y of [1879,1904,1938,1939])cut(y);
 if(base.role==='polity'&&base.sourceName==='Czechoslovakia')for(const y of [1938,1939])cut(y);
 if(base.role==='polity'&&base.sourceName==='New Hebrides')cut(1906);
 if(base.role==='polity'&&base.sourceName==='Rattanakosin Kingdom')for(const y of [1893,1907,1909])cut(y);

 if(base.sourceName==='United Arab Republic'&&base.sourceWikidata==='Q170468')cut(1971);
 if(base.sourceName==='New France'&&base.sourceWikidata==='Q170604')cut(1763);
 if(base.sourceName==='(Dutch Republic)'||base.components.includes('Portuguese Ceylon')){cut(1638);cut(1658);cut(1659);cut(1796)}
 if(base.sourceName==='(Spanish Empire)'){cut(1629);cut(1638)}
 if(base.components.includes('British Cape Colony'))for(const y of [1797,1803,1806,1808,1811,1820,1885])cut(y);
 if(base.sourceName==='New Netherland'&&base.sourceWikidata==='Q382593')cut(1675);
 if(base.sourceIndex===13271)cut(1964);
 if(base.sourceIndex===13265)cut(1964);
 if(base.role==='composite'&&base.sourceName==='(British Empire)'&&base.components.includes('British Gold Coast')){cut(1905);cut(1958);cut(1960)}
 if(base.role==='composite'&&base.sourceName==='(British Empire)'&&base.components.includes('British East Africa')){cut(1961);cut(1969)}
 if(base.role==='composite'&&base.sourceName==='(Kingdom of France)'&&base.components.includes('New France')){cut(1763);cut(1791)}
 if(base.sourceName==='Netherlands Antilles'&&base.sourceWikidata==='Q25227'){cut(1976);cut(1986);cut(2010)}
 if(base.sourceName==='Estado Novo'&&base.sourceWikidata==='Q824489'){cut(1933);cut(1974)}
 if(base.sourceIndex===13399)cut(2000);
 if(base.sourceIndex===7783)cut(1516);
 if(base.sourceIndex===5295)cut(1210);
 if(base.sourceIndex===4776)cut(1126);
 if(base.sourceIndex===4678)cut(1094);
 if(base.sourceName==='Republic of Benin'&&base.sourceWikidata==='Q962'){cut(1975);cut(1990)}
 if(isRhodesiaAuthorityWitness(base)&&base.sourceIndex===13289){cut(1970);cut(1971);}
 if(base.sourceIndex===13249)cut(1984);
 if(isBrazilConstitutionWitness(base)){for(const year of [1934,1935,1937,1938])cut(year);}
 if(base.sourceIndex===13267)cut(1966);
 for(const boundary of albaniaChronologyCuts(base))cut(boundary);
 if(base.sourceIndex===13245)cut(1963);
 if(base.sourceIndex===13306)cut(1970);
 if(base.sourceIndex===13371)cut(1990);
 for(const boundary of congoFreeStateCuts(base))cut(boundary);
 for(const boundary of northYemenAuthorityCuts(base))cut(boundary);
 for(const boundary of tunisiaAuthorityCuts(base))cut(boundary);
 for(const boundary of burmaAuthorityCuts(base))cut(boundary);
 // Regional review: preserve source identity and isolate historical transitions.
 if(sakhalinExchangeEvidence.records.slice(0,2).some(([index,name,f,t,hash])=>base.sourceIndex===index&&base.sourceName===name&&base.geometryId===hash)&&base.role==='polity'){cut(1875);cut(1876);}
 if(base.role==='polity'){
  if(base.sourceIndex===7499&&base.sourceName==='Novgorod Republic'){cut(1478);cut(1479);}
  if(base.sourceIndex===7517&&base.sourceName==='Tver'){cut(1485);cut(1486);}
  if(base.sourceIndex===7747&&base.sourceName==='Pskov Republic'){cut(1510);cut(1511);}
  if(base.sourceIndex===8198&&base.sourceName==='Livonian Conference'){cut(1561);cut(1562);}
  if(base.sourceIndex===13560&&base.sourceName==='Chechen Republic'){cut(2003);}
  if(base.sourceIndex===13490&&base.sourceName==='Chechen Republic'){cut(1994);}
 }
 // The 1922 Far Eastern transition is a dated attribution, not a reconstruction.
 if(base.role==='polity'&&base.sourceIndex===12579&&base.sourceName==='Provisional Priamurye Government'&&base.geometryId==='65ce69fb89fe34c065b5c579bfdd6e7b45de2efc29c485b3960cbe6633565d6e')cut(1923);
 if(base.role==='polity'&&base.sourceIndex===12567&&base.sourceName==='Ottoman Empire'&&base.geometryId==='731779d47766cadd6ce35d9a4b449fb0445677c0641ba634e428f77867f66a79')cut(1923);
 if(base.role==='polity'&&base.sourceIndex===12700&&base.sourceName==='Weimar Republic'&&base.geometryId==='1a2c235c4a5f2af9da82fed58b71f3450a1f8cae60da9008b947f41154f7b549'){cut(1933);cut(1934);}
 const statusRules=modernStatusRulesFor(base);
 for(const rule of statusRules){cut(rule.from);cut(rule.to+1);}
 const koreanAuthority=base.role==='polity'&&base.sourceName===koreanAuthorityWitness.name&&base.sourceWikidata===koreanAuthorityWitness.qid&&base.geometryId===koreanAuthorityWitness.geometryId&&koreanAuthorityWitness.rows.some(([index,start,end])=>base.sourceIndex===index&&base.sourceFrom===start&&base.sourceTo===end);
 if(koreanAuthority){for(const year of [1906,1907,1908,1910])cut(year);}
 const fijiCession=base.role==='polity'&&base.sourceIndex===fijiCessionWitness.index&&base.sourceName===fijiCessionWitness.name&&base.sourceWikidata===fijiCessionWitness.qid&&base.sourceFrom===fijiCessionWitness.from&&base.sourceTo===fijiCessionWitness.to&&base.geometryId===fijiCessionWitness.geometryId;
 if(fijiCession){cut(fijiCessionWitness.cessionYear);cut(fijiCessionWitness.cessionYear+1);}
 const titleRules=historicalTitleCorrections.filter(([name,qid])=>base.role==='polity'&&base.sourceName===name&&base.sourceWikidata===qid);
 for(const [, , start,end] of titleRules){cut(start);cut(end+1);}
 const sorted=[...cuts].sort((a,b)=>a-b);
 for(let i=0;i+1<sorted.length;i++){
  const from=sorted[i]===0?1:sorted[i],to=sorted[i+1]-1===0?-1:sorted[i+1]-1;
  if(from>to)continue;
  let r={...base,from,to};
  const reasons=[],reasonsRu=[],sources=new Set();
  const note=(reason,urls,ru)=>{reasons.push(reason);if(ru)reasonsRu.push(ru);for(const url of urls)sources.add(url)};
  const rename=(name,nameRu,url,reason,reasonRu)=>{r={...r,name,nameRu,nameStatus:'reviewed'};note(reason,[url],reasonRu);};
  if(koreanAuthority){
   const nullity='https://treaties.un.org/doc/Publication/UNTS/Volume%20583/v583.pdf#page=50';
   const preAnnexation=[
    [1905,1905,'Korean Empire (Japanese control of foreign affairs from 17 November)','Корейская империя (японский контроль внешних сношений с 17 ноября)','The imposed arrangement of 17 November 1905 placed Korean foreign relations under Japanese direction; the emperor and Korean administration had not yet been replaced by colonial government. The 1905 label identifies the dated transition, not the status for the entire year.','Навязанное соглашение 17 ноября 1905 г. передало руководство внешними сношениями Кореи Японии; император и корейская администрация ещё не были заменены колониальным правительством. Подпись 1905 г. датирует переход, а не утверждает такое положение весь год.','https://history.state.gov/historicaldocuments/frus1905/d597','https://dokdo.mofa.go.kr/m/eng/pds/pomflet_03.jsp'],
    [1906,1906,'Korean Empire (under Japanese protectorate)','Корейская империя (под протекторатом Японии)','The residency-general began operating in Seoul on 1 February 1906 pursuant to the 1905 arrangement. The Korean Empire was subject to Japanese control of its external relations, not a fully autonomous state.','Генерал-резидентство открылось в Сеуле 1 февраля 1906 г. по соглашению 1905 г. Корейская империя находилась под японским контролем внешних сношений, а не обладала полной самостоятельностью.','https://history.state.gov/historicaldocuments/frus1906p2/d160','https://dokdo.mofa.go.kr/m/eng/pds/pomflet_03.jsp'],
    [1907,1907,'Korean Empire (Japanese control of administration from 24 July)','Корейская империя (японский контроль управления с 24 июля)','The agreement of 24 July 1907 extended the resident-general’s control to lawmaking and administration; this annual label marks the dated escalation without implying the same powers before July.','Соглашение 24 июля 1907 г. расширило контроль генерал-резидента на законодательство и управление; годовая подпись датирует усиление контроля, не распространяя его на весь год до июля.','https://history.state.gov/historicaldocuments/frus1907p2/d190','https://dokdo.mofa.go.kr/eng/pds/pomflet_04.jsp'],
    [1908,1909,'Korean Empire (under Japanese resident-general’s control)','Корейская империя (под контролем японского генерал-резидента)','Under the 1907 arrangement, Korean legislation and administration required the resident-general’s assent. The Korean imperial institutions persisted before the 1910 annexation; the source outline does not establish exact effective control.','По соглашению 1907 г. корейские законы и управление зависели от согласия генерал-резидента. Институты Корейской империи сохранялись до аннексии 1910 г.; исходный контур не устанавливает пределы фактического контроля.','https://history.state.gov/historicaldocuments/frus1907p2/d190','https://dokdo.mofa.go.kr/eng/pds/pomflet_04.jsp']
   ];
   const step=preAnnexation.find(([start,end])=>from>=start&&to<=end);
   if(step){const [,,name,nameRu,reason,reasonRu,primary,korean]=step;r={...r,name,nameRu,nameStatus:'reviewed'};note(reason+' The 1965 normalization treaty expressly confirmed the earlier agreements null and void; describing actual political control does not validate them.',[primary,korean,nullity],reasonRu+' Договор о нормализации отношений 1965 г. подтвердил недействительность прежних соглашений; описание фактической власти не означает признания их законности.');}
   if(from===1910&&to===1910){
    r={...r,entityId:identity('reviewed-polity','korea-japanese-colonial-administration'),name:'Korea (Japanese annexation on 29 August; colonial administration)',nameRu:'Корея (аннексия Японией 29 августа; колониальное управление)',nameStatus:'reviewed'};
    note('The annexation instrument was signed on 22 August 1910 and promulgated on 29 August; Japan then assumed colonial administration. Article II of the 1965 normalization treaty confirmed the earlier agreements null and void, so the annual political label records actual colonial rule, not its legal approval. The pinned Japanese source outline in 1910 does not cover the two Korean components; the 1911 Japanese aggregate contains their topological equivalents. Retain the separate 1910 candidate outline rather than invent a boundary or lose coverage. No source overlap is resolved by this attribution.',[
     'https://history.state.gov/historicaldocuments/frus1910/d705','https://dokdo.mofa.go.kr/m/eng/pds/pomflet_05.jsp',nullity
    ],'Акт аннексии подписан 22 августа 1910 г. и обнародован 29 августа; после этого Япония осуществляла колониальное управление. Статья II договора о нормализации отношений 1965 г. подтвердила недействительность прежних соглашений, поэтому подпись фиксирует фактическое колониальное управление, а не признаёт его законность. Закреплённый японский контур 1910 г. не покрывает два корейских компонента; японский сводный контур 1911 г. содержит их топологические эквиваленты. Отдельный контур-кандидат 1910 г. сохранён, чтобы не выдумывать границу и не потерять территорию. Пересечения исходных контуров этой атрибуцией не закрываются.');
   }
  }

  if(fijiCession&&from>=fijiCessionWitness.cessionYear&&to<=fijiCessionWitness.to){
   const transition=from===fijiCessionWitness.cessionYear;
   r={...r,entityId:identity('reviewed-polity','fiji-british-colony'),name:transition?'Fiji (cession to Britain on 10 October)':'Fiji (British colony)',nameRu:transition?'Фиджи (переход к британской колонии 10 октября)':'Фиджи (британская колония)',nameStatus:'reviewed'};
   note('The deed of 10 October 1874 transferred sovereignty over Fiji to the British Crown, and a colonial governor administered the territory. This retained separate outline represents the British dependency, not an independent kingdom. In the pinned atlas the three Fiji components are not otherwise represented in 1874–1876; the 1877 British aggregate contains their topological equivalents. The 1874 annual label explicitly dates the transition; neither the colony throughout that whole year nor an independently surveyed coastline is asserted.',[
     'https://history.state.gov/historicaldocuments/frus1895p1/d686','https://www.parliament.gov.fj/our-story/'
   ],'Акт уступки от 10 октября 1874 г. передал суверенитет над Фиджи британской Короне; территорией управлял колониальный губернатор. Сохранённый отдельный контур обозначает британскую колонию, не независимое королевство. В закреплённом исходном атласе три контура Фиджи иначе не представлены в 1874–1876 гг.; британская сводная запись 1877 г. включает их топологические эквиваленты. Подпись 1874 г. явно датирует переход: не утверждается существование колонии весь этот год или независимая съёмка берегов.');
  }

  const nogaiReview=nogaiChronologyReview(base,from,to);
  if(nogaiReview){
   r={...r,name:nogaiReview.name,nameRu:nogaiReview.nameRu,nameStatus:'reviewed'};
   note(nogaiReview.reason,nogaiReview.sources,nogaiReview.reasonRu);
  }
  const eastGeorgia=easternGeorgiaReview(base,from,to);
  if(eastGeorgia){
   r={...r,name:eastGeorgia.name,nameRu:eastGeorgia.nameRu,entityId:eastGeorgia.entityId,nameStatus:'reviewed'};
   note(eastGeorgia.reason,eastGeorgia.sources,eastGeorgia.reasonRu);
  }
  const kazakhReview=kazakhChronologyReview(base,from,to);
  if(kazakhReview){
   r={...r,name:kazakhReview.name,nameRu:kazakhReview.nameRu,nameStatus:'reviewed'};
   note(kazakhReview.reason,kazakhReview.sources,kazakhReview.reasonRu);
  }
  const zanzibarReview=zanzibarChronologyReview(base,from,to);
  if(zanzibarReview){
   r={...r,name:zanzibarReview.name,nameRu:zanzibarReview.nameRu,entityId:identity(...zanzibarChronologyWitness.identity),nameStatus:'reviewed'};
   note(zanzibarReview.reason,zanzibarReview.sources,zanzibarReview.reasonRu);
  }
  const brazilAuthority=brazilAuthorityAt(base,from,to);
  if(brazilAuthority){const {name,nameRu,entityId,review}=brazilAuthority;r={...r,name,nameRu,entityId,nameStatus:'reviewed'};note(review.reason,review.sources,review.reasonRu);}
  if(base.role==='polity'&&base.sourceName==='Qatar Protectorate'&&base.sourceWikidata==='Q944391'&&
     [13047,13143].includes(base.sourceIndex)&&base.geometryId===muscatWitnessHash){
   r={...r,entityId:identity('source-polity','Sultanate of Muscat and Oman','Q157734')};
   rename('Sultanate of Muscat and Oman','Султанат Маскат и Оман','https://qdl.qa/en/archive/81055/vdc_100023550810.0x000042',
    'This outline is identical to the 1946 Muscat and Oman source revision and lies in Oman, not Qatar. The contemporary treaties distinguish the sultanate from Qatar. The outline does not establish exact internal control by the sultan and imamate.',
    'Контур полностью совпадает с исходной картой Маската и Омана за 1946 г. и находится в Омане, а не в Катаре. Договоры того времени различают эти территории. Контур не устанавливает точного раздела власти султана и имамата.');
  }
  if(base.role==='polity'&&base.sourceName==='Union of Soviet Socialist Republics'&&
     [12966,13004,13029,13066,13104,13124].includes(base.sourceIndex)){
   note('The imported footprint wrongly includes Warsaw and other Polish cities in 1945–1952. The 1945 frontier treaty entered into force in 1946; a separate exchange took place in 1951. The source fill is not evidence of Soviet sovereignty in Poland.',
    [polishFrontierTreaty,polishExchangeTreaty],
    'Исходный советский контур ошибочно включает Варшаву и другие польские города. Договор 1945 г. вступил в силу в 1946 г., а в 1951 г. состоялся отдельный обмен участками. Исходная заливка не означает принадлежности этих городов СССР.');
  }
  if(from===1875&&to===1875&&base.role==='polity'&&sakhalinExchangeEvidence.records.slice(0,2).some(([index,name,f,t,hash])=>base.sourceIndex===index&&base.sourceName===name&&base.geometryId===hash)){
   note('The Treaty of Saint Petersburg was signed on 25 April / 7 May 1875. Articles I and II exchanged Japanese rights on Sakhalin for the enumerated Kuril islands. This source is not day-dated; its outline is retained as a transitional 1875 source, not a map of the full year or a treaty demarcation.',sakhalinExchangeEvidence.sources,
    'Петербургский договор подписан 25 апреля / 7 мая 1875 г. Статьи I и II закрепили отказ Японии от прав на Сахалин в обмен на перечисленные Курильские острова. День исходного годового среза неизвестен; контур 1875 г. сохранён как переходный, не отражающий неизменную принадлежность в течение года или точное межевание.');
  }
  const siberianReview=siberianChronologyReview(base,from,to);
  if(siberianReview){r={...r,name:siberianReview.name,nameRu:siberianReview.nameRu,nameStatus:'reviewed'};note(siberianReview.reason,siberianReview.sources,siberianReview.reasonRu)}
  const kalmykReview=kalmykChronologyReview(base,from,to);
  if(kalmykReview){
   r={...r,name:kalmykReview.name,nameRu:kalmykReview.nameRu,nameStatus:'reviewed'};
   note(kalmykReview.reason,kalmykReview.sources,kalmykReview.reasonRu);
  }
  const kazanReview=kazanChronologyReview(base,from,to);
  if(kazanReview){r={...r,name:kazanReview.name,nameRu:kazanReview.nameRu,nameStatus:'reviewed'};note(kazanReview.reason,kazanReview.sources,kazanReview.reasonRu)}
  const crimeanReview=crimeanChronologyReview(base,from,to);
  if(crimeanReview){r={...r,name:crimeanReview.name,nameRu:crimeanReview.nameRu,nameStatus:'reviewed'};note(crimeanReview.reason,crimeanReview.sources,crimeanReview.reasonRu)}
  // Historical legal scope warnings. Keep the immutable source polygon:
  // these independent treaties are not digital cadastral boundary datasets.

  // A treaty or an occupation can change direct administration without
  // transferring sovereignty. The original Cliopatria footprint is retained
  // only as thematic evidence during a split-year transition; no replacement
  // borders are synthesized from it.
  if(base.role==='polity'&&['Union of Soviet Socialist Republics','Soviet Union','USSR'].includes(base.sourceName)&&from===1991&&to===1991){
   r={...r,nameRu:'СССР (переходный 1991 год)',nameStatus:'reviewed'};
   note('The Soviet outline represents a state that existed during 1991, not the borders at the end of December. Russia continued UN membership on 24 December; the union dissolved in December. Successor borders are not inferred from this polygon.',
    ['https://www.un.org/en/about-us/member-states/russian-federation','https://history.state.gov/milestones/1989-1992/collapse-soviet-union'],
    'Контур СССР относится к периоду его существования в 1991 г., а не к концу декабря. 24 декабря Россия уведомила ООН о продолжении членства СССР; в декабре Союз прекратил существование. Границы независимых республик этим контуром не определяются.');
  }
  if(base.role==='polity'&&base.sourceName==='Russian Empire'&&from>=1809&&to<=1917){
   note('Finland was an autonomous grand duchy within the empire from 1809 until independence in December 1917. A single imperial outline does not establish its internal boundaries.',
    ['https://infofinland.fi/en/information-about-finland/finnish-history'],
    'Финляндия с 1809 г. являлась автономным великим княжеством в составе империи до независимости в декабре 1917 г. Общая заливка империи не устанавливает внутренние границы княжества.');
   if(from>=1815)note('The Congress of Vienna established the Kingdom of Poland in personal union with the Russian emperor. Its outline and the imperial frontier require separate dated cartographic evidence.',
    ['https://www.loc.gov/item/2018688636/','https://imperiia.scalar.fas.harvard.edu/imperiia/geographical-atlas'],
    'После Венского конгресса 1815 г. Царство Польское находилось под властью российского императора. Его внутренние границы и внешние границы империи требуют отдельной датированной картографии.');
   if(from===1917&&to===1917){
    r={...r,nameRu:'Российская империя (переходный 1917 год)',nameStatus:'reviewed'};
    note('The monarchy ended in March 1917. The source outline is not a map of the Russian Republic or of the civil-war front.',
     ['https://history.state.gov/countries/russia'],'В марте 1917 г. монархия прекратила существование; исходный контур не является картой Российской республики или фронтов Гражданской войны.');
   }
  }
  if(base.role==='polity'&&['Finland','Republic of Finland','Grand Duchy of Finland'].includes(base.sourceName)&&from>=1809&&to<=1947){
   const urls=['https://finland.fi/life-society/main-outlines-of-finnish-history/','https://um.fi/current-affairs/-/asset_publisher/gc654PySnjTX/content/suomi-vuonna-nolla'];
   if(to<=1916)note('Autonomous Grand Duchy within the Russian Empire; not an independent state.',urls,'Автономное Великое княжество Финляндское в составе Российской империи, не независимое государство.');
   if(from===1917)note('Independence declared 6 December 1917; recognised by the Bolshevik government on 31 December. The year is transitional.',urls,'Независимость провозглашена 6 декабря 1917 г.; признана Совнаркомом 31 декабря. Год переходный.');
   if(from>=1918&&to<=1920)note('Independent Finland; the civil war of 1918 did not remove statehood. The Treaty of Tartu in October 1920 established the border.',urls,'Независимая Финляндия; Гражданская война 1918 г. не прекращала государственность. Тартуский договор октября 1920 г. установил границу.');
   if(from>=1939&&to<=1947)note('The Winter War peace took effect in March 1940; the 1944 armistice and 1947 peace settled further territorial changes including Petsamo. Military lines and legal borders are distinct.',urls,'После Московского мира марта 1940 г. Финляндия уступила территории СССР; перемирие 1944 г. и мир 1947 г. закрепили дальнейшие изменения, включая Петсамо. Военный контроль и правовая граница различаются.');
  }
  if(base.role==='polity'&&base.sourceName==='Montenegro'){
   const docs=['https://history.state.gov/historicaldocuments/frus1878/d523',
    'https://www.gov.me/en/digital-museum/13-july-symbol-of-montenegrin-statehood?year=1941',
    'https://cds-ngo.me/en/great-powers-and-the-international-recognition-and-delimitation-of-montenegro-in-the-period-1878-1884/',
    'https://pressto.amu.edu.pl/bp/article/view/1766'];
   const transitional=(en,ru,english,russian)=>{
    r={...r,role:'settlement',sourceRole:'polity',name:en,nameRu:ru,nameStatus:'reviewed'};
    note(english,docs,russian);
   };
   if(from===1878)transitional('Montenegro (1878 Berlin Treaty territorial transition)',
    'Черногория (Берлинский трактат 1878 года; переходные границы)',
    'Montenegro was recognized as independent by the 13 July 1878 Treaty of Berlin and received territorial changes; the imported entire-year outline is not a treaty demarcation.',
    'Берлинский трактат 13 июля 1878 года признал независимость Черногории и изменил территориальные условия. Исходная граница на весь год не является подтверждённой линией договора.');
   else if(from===1880)transitional('Montenegro (1880 Ulcinj transfer transition)',
    'Черногория (передача Улциня в ноябре 1880 года)',
    'Ulcinj/Dulcigno was handed over only in November 1880 after the contested Berlin settlement. The pre/post-transfer border cannot be inferred from a whole-year coastline.',
    'Улцинь передан Черногории в ноябре 1880 года, после споров об исполнении Берлинского договора. Нельзя подменять смену границы единым контуром на весь 1880 год.');
   else if(from===1910){
    r={...r,name:'Kingdom of Montenegro (proclaimed 1910; outline unverified)',
      nameRu:'Королевство Черногория (провозглашено в 1910 году; контур не проверен)',nameStatus:'reviewed'};
    note('Montenegro was proclaimed a kingdom in 1910. This is a title change, not the disappearance of state sovereignty or a surveyed border.',docs,
      'Черногория стала королевством в 1910 году. Само провозглашение не прерывало государственный суверенитет и не меняло территориальную границу.');
   }else if(from===1911){
    r={...r,name:'Kingdom of Montenegro (before the Balkan Wars; outline unverified)',
      nameRu:'Королевство Черногория (до Балканских войн; контур не проверен)',nameStatus:'reviewed'};
    note('The kingdom title continued in 1911; territorial enlargement during the Balkan Wars must not be backdated.',docs,
      'В 1911 году существовало Королевство Черногория; территориальные расширения 1912–1913 годов ещё не произошли.');
   }else if(from===1912)transitional('Kingdom of Montenegro (1912 First Balkan War; changing control)',
    'Королевство Черногория (1912 год: Первая Балканская война)',
    'The First Balkan War began in October 1912. Military control during the year is not a single sovereign boundary.',
    'Первая Балканская война началась в октябре 1912 года. Линия военного контроля в течение года менялась и не восстановлена.');
   else if(from===1913)transitional('Kingdom of Montenegro (1913 territorial settlement; changing control)',
    'Королевство Черногория (1913 год: послевоенные территориальные изменения)',
    'Post-war territorial arrangements in 1913 differ from the campaigning front and cannot be read from the same raw polygon.',
    'Послевоенные договорённости 1913 года отличаются от фронтов 1912 года; единый старый контур не подтверждает линию нового разграничения.');
   else if(from>=1879&&to<=1909){
    r={...r,name:'Montenegro (post-Berlin, pre-Balkan-Wars; outline unverified)',
      nameRu:'Черногория (после Берлинского договора, до Балканских войн; контур не проверен)',nameStatus:'reviewed'};
    note('Montenegro was independent but border demarcations and the November 1880 transfer of Ulcinj mean the post-1913 footprint must not be backdated to 1900.',docs,
      'Независимость подтверждена, но разграничение 1878–1880 годов и позднейшее расширение 1912–1913 годов не позволяют использовать один современный контур для 1900 года.');
   }else if(from===1914){
    r={...r,name:'Kingdom of Montenegro (after 1912–1913 expansion; outline unverified)',
     nameRu:'Королевство Черногория (после расширений 1912–1913 годов; контур не проверен)',nameStatus:'reviewed'};
    note('1914 kingdom included territorial acquisitions of the 1912–13 Balkan Wars but its exact coastline and frontier require a dated comparison.',docs,
     'К 1914 году королевство получило территории по итогам Балканских войн; точную границу нужно сверить с датированной картой.');
   }
  }
  if(base.role==='polity'&&base.sourceName==='Kingdom of Sardinia'){
   const docs=['https://www.treccani.it/enciclopedia/regno-di-sardegna_%28Enciclopedia-dei-ragazzi%29/',
    'https://www.treccani.it/enciclopedia/torino_%28Dizionario-di-Storia%29/',
    'https://history.state.gov/countries/piedmont-sardinia',
    'https://history.state.gov/countries/genoa'];
   const transitional=(en,ru,english,russian)=>{
    r={...r,role:'settlement',sourceRole:'polity',name:en,nameRu:ru,nameStatus:'reviewed'};
    note(english,docs,russian);
   };
   if(from===1798)transitional('Savoy monarchy (1798 French occupation transition)',
    'Савойская монархия (французская оккупация Пьемонта в 1798 году)',
    'French troops occupied Turin in December 1798. The mainland and the island Sardinia cannot be painted as one uninterrupted effective government throughout the year.',
    'Французские войска заняли Турин в декабре 1798 года. Не следует изображать материковые владения и остров Сардинию как одну территорию непрерывного управления в течение всего года.');
   else if(from===1799)transitional('Savoy court on Sardinia; Piedmont contested in 1799 (historical source footprint)',
    'Савойский двор на Сардинии; Пьемонт оспаривался в 1799 году (ареал источника)',
    'The Savoy court was on Sardinia. Piedmont changed military administration during the 1799 campaigns; a single mainland and island political extent is false.',
    'Савойский двор находился на острове Сардиния, а материковый Пьемонт менял военное управление во время кампаний 1799 года.');
   else if(from===1800)transitional('Savoy Sardinia / renewed French control of Piedmont (1800 transition)',
    'Савойская Сардиния / восстановление французского контроля в Пьемонте (1800)',
    'France regained Turin in June 1800, while the Savoy crown remained on Sardinia. The same polygon cannot be the full-year de facto border.',
    'В июне 1800 года французская армия снова заняла Турин. Савойская династия сохраняла остров Сардинию: материковый контур не отражает власть в течение всего года.');
   else if(from>=1801&&to<=1813)transitional('Savoy crown on Sardinia / Piedmont incorporated in France (source footprint)',
    'Савойский дом на Сардинии / Пьемонт в составе Франции (исходный ареал)',
    'Piedmont was annexed to France during the Napoleonic era while the Savoy crown retained the island. The imported aggregate is not one state border.',
    'Пьемонт входил в состав Франции, а Савойский двор сохранял остров Сардинию. Объединённая заливка не подтверждает границу одного государства.');
   else if(from===1814)transitional('Kingdom of Sardinia (1814 Savoy restoration transition)',
    'Сардинское королевство (восстановление Савойской власти в 1814 году)',
    'Savoy government returned to Piedmont in 1814; its original full-year polygon does not show the military and administrative handover.',
    'В 1814 году Савойская власть восстановлена в Пьемонте; весь год нельзя обозначать одной неподвижной границей.');
   else if(from===1815)transitional('Kingdom of Sardinia (1815 Genoa incorporation transition)',
    'Сардинское королевство (присоединение Генуи в 1815 году)',
    'The 1815 Vienna settlement incorporated the former Republic of Genoa; the old source polygon is not a verified pre/post-addition frontier.',
    'В 1815 году присоединены земли бывшей Генуэзской республики; старый контур не доказывает точную границу до и после включения.');
   else if(from===1860)transitional('Kingdom of Sardinia (1860 Savoy and Nice cessions; transition)',
    'Сардинское королевство (уступка Савойи и Ниццы в 1860 году)',
    'Savoy and Nice were ceded to France in 1860; a single unchanged polygon is not a dated pre/post-cession frontier.',
    'Савойя и Ницца уступлены Франции в 1860 году. Прежний полигон не может служить точной границей до и после уступки.');
  }
  if(base.role==='polity'&&base.sourceName==='Ottoman Empire'){
   const docs=['https://history.state.gov/historicaldocuments/frus1878/d523',
    'https://assets.cambridge.org/97805218/80602/excerpt/9780521880602_excerpt.pdf',
    'https://tile.loc.gov/storage-services/master/frd/frdcstdy/tu/turkeycountrystu00metz_0/turkeycountrystu00metz_0.pdf'];
   const status='Directly administered provinces, nominal suzerainty and foreign military administration did not have the same boundaries.';
   const transl=(en,ru,english,russian)=>{
    r={...r,role:'settlement',sourceRole:'polity',name:en,nameRu:ru,nameStatus:'reviewed'};
    note(english,docs,russian);
   };
   if([1878,1881,1882,1898,1908,1912,1913,1914].includes(from)){
    const description={
     1878:'Berlin settlement: recognition of Balkan independences; Bulgarian autonomy; Austria-Hungary administration in Bosnia; British administration of Cyprus.',
     1881:'France established a protectorate in Tunisia without mapping every Ottoman legal claim.',
     1882:'British forces occupied Egypt while the Ottoman legal relationship persisted.',
     1898:'Crete entered a new autonomous arrangement under international pressure.',
     1908:'Bulgaria declared independence and Austria-Hungary annexed Bosnia-Herzegovina.',
     1912:'Balkan Wars and Italian annexation of Tripolitania changed direct control.',
     1913:'Balkan Wars settlements changed borders through the year.',
     1914:'Britain annexed Cyprus and declared a protectorate over Egypt as the First World War began.'
    }[from];
    transl('Ottoman Empire ('+from+' administration / treaty transition; historical footprint)',
      'Османская империя ('+from+' год: смена управления или договора; ареал источника)',
      description+' '+status+' A single annual source polygon is not a verified contemporaneous frontier.',
      'В '+from+' году договоры, войны или изменение формы зависимости затронули управление и территориальную принадлежность отдельных областей. Исходный полигон не доказывает единую точную границу всего года.');
   }else if(from>=1879&&to<=1911){
    r={...r,name:'Ottoman Empire (direct rule versus suzerainty; scope unverified)',
      nameRu:'Османская империя (прямое управление и номинальный сюзеренитет различаются)',nameStatus:'reviewed'};
    note(status+' The source outline must not silently equate the 1878–1911 dependent or occupied territories with uniform direct rule.',docs,
      'В период 1878–1911 годов непосредственное управление, зависимость и иностранная военная администрация были разными режимами. Границы исходного контура не подтверждены.');
   }
  }

  // The source is a *historical footprint*, not a cadastre of the Roman
  // Republics, Napoleonic departments or post-1860 papal remnant. Do not
  // invent successor borders from the old outline.
  if(base.role==='polity'&&base.sourceName==='Papal States'){
   const sources=['https://www.archontology.org/nations/italy/papal_states/01_polity.php',
    'https://www.treccani.it/enciclopedia/legazioni-e-delegazioni_%28Enciclopedia-Italiana%29/',
    'https://www.encyclopedia.com/religion/encyclopedias-almanacs-transcripts-and-maps/states-church'];
   const thematic=(en,ru,reason,reasonRu)=>{
    r={...r,role:'settlement',sourceRole:'polity',name:en,nameRu:ru,nameStatus:'reviewed'};
    note(reason,sources,reasonRu);
   };
   if(from>=1791&&to<=1796){
    r={...r,name:'Papal States (Avignon and Venaissin detached; historical outline unverified)',
     nameRu:'Папская область (после утраты Авиньона и Венессена; граница не проверена)',nameStatus:'reviewed'};
    note('France annexed Avignon and the Comtat Venaissin in 1791. This imported historic outline must not silently retain those enclaves.',sources,
     'В 1791 году Франция присоединила Авиньон и графство Венессен; исходный контур не подтверждает их дальнейшую папскую принадлежность.');
   }else if(from===1797){
    thematic('Papal States (1797 Treaty of Tolentino; territorial transition)',
     'Папская область (Толентинский договор 1797 года; переход территории)',
     'The Treaty of Tolentino forced the cession of Bologna, Ferrara and Romagna in 1797; this former source outline is not a proven before/after border.',
     'По Толентинскому договору 1797 года уступлены Болонья, Феррара и Романья. Единый исходный контур не показывает переход внутри года.');
   }else if(from===1798){
    thematic('Former Papal States / Roman Republic proclaimed (1798)',
     'Бывшая Папская область / Римская республика провозглашена в 1798 году',
     'A Roman Republic was proclaimed in February 1798; the former Papal territory should not be shown as unbroken Papal sovereignty during that year.',
     'В феврале 1798 года провозглашена Римская республика; прежнюю Папскую область нельзя показывать как непрерывное суверенное государство всего года.');
   }else if(from===1799){
    thematic('Roman Republic suppressed in 1799 (historic Papal footprint)',
     'Римская республика подавлена в 1799 году (исторический ареал Папской области)',
     'The Roman Republic ended in September 1799. Military and civil administration changed; no single Papal government controlled this entire polygon for the whole year.',
     'В сентябре 1799 года Римская республика прекратила существование; власть менялась, и папский суверенитет над прежним контуром не был непрерывным весь год.');
   }else if(from===1800){
    thematic('Papal States (1800 restoration transition; footprint unverified)',
     'Папская область (восстановление в 1800 году; контур не проверен)',
     'Restoration of papal administration in 1800 was not a uniform authority throughout that year.',
     'Восстановление папского управления в 1800 году не означает одинаковую власть на всей территории в течение полного года.');
   }else if(from===1808){
    thematic('Papal States (1808 French occupation and Marches annexation; transition)',
     'Папская область (1808: оккупация Рима и аннексия Марке; переходный контур)',
     'French troops occupied Rome and the Marches were annexed to the Napoleonic Kingdom of Italy in 1808; the old Papal polygon no longer establishes one uniform ruler.',
     'В 1808 году французские войска заняли Рим, а Марке были присоединены к наполеоновскому Итальянскому королевству. Единый папский полигон неверен.');
   }else if(from===1809){
    thematic('Papal States annexation completed in 1809 (territorial transition)',
     'Папская область: завершение французской аннексии в 1809 году',
     'The remaining Papal lands, including Rome, were annexed by Napoleon in May–June 1809. No sovereign Papal polygon is valid for the whole transition year.',
     'В мае–июне 1809 года остаток Папской области, включая Рим, присоединили к Французской империи. Контур не подтверждает единого владельца на весь год.');
   }else if(from>=1810&&to<=1813){
    thematic('Former Papal States under Napoleonic administration (1810–1813)',
     'Бывшая Папская область под французской властью в 1810–1813 годах',
     'From 1810 to 1813 the Papal States were not an independent sovereign state. The retained old footprint is thematic, not a surveyed boundary of French departments.',
     'В 1810–1813 годах самостоятельной Папской области не существовало. Прежний контур сохранён тематически, не как граница французских департаментов.');
   }else if(from===1814){
    thematic('Papal States (1814 restoration transition; source footprint)',
     'Папская область (переходный 1814 год; исходный контур)',
     'The 1814 restoration followed changing Napoleonic and Neapolitan control. A full-year Papal polygon would hide the transition.',
     'Восстановление папской администрации в мае 1814 года последовало за сменой наполеоновского и неаполитанского управления. Одного установленного владельца для всего года нет.');
   }else if(from===1849){
    thematic('Roman Republic / restored Papal rule (1849 transition)',
     'Римская республика / восстановление папской власти (переходный 1849 год)',
     'A Roman Republic was proclaimed 9 February 1849 and suppressed in July. Do not paint the whole year as continuously ruled by the Pope.',
     '9 февраля 1849 года провозглашена Римская республика; в июле она была подавлена. Папская власть не была непрерывной в течение 1849 года.');
   }else if(from===1859){
    thematic('Papal States (Romagna secession in 1859; transition)',
     'Папская область (выход Романьи в 1859 году; переходный контур)',
     'Romagna broke from papal rule during the 1859 upheavals before formal annexation in 1860. A single Papal outline for 1859 masks changing control.',
     'В 1859 году в Романье произошло отстранение папской администрации; формальное присоединение последовало в 1860 году. Карта 1859 года переходная.');
   }else if(from===1860){
    thematic('Papal States (1860 territorial cessions; unreconstructed outline)',
     'Папская область (территориальные уступки 1860 года; граница не восстановлена)',
     'The 1860 annexations stripped Romagna, the Marches and Umbria from papal authority. The original year-wide outline is not an accepted before/after border.',
     'В 1860 году Романья, Марке и Умбрия перешли из-под папского управления. Единый контур за весь год не подтверждён.');
   }else if(from>=1861&&to<=1869){
    r={...r,name:'Papal States (reduced territory after 1860; outline unverified)',
     nameRu:'Папская область (сократившаяся территория после 1860 года; граница не проверена)',nameStatus:'reviewed'};
    note('After the 1860 annexations the Papal States survived mainly around Rome and Latium. The imported pre-unification outline must not be treated as an approved frontier.',sources,
     'После утрат 1860 года Папская область сохранялась главным образом вокруг Рима и Лация. Исходный контур нельзя считать подтверждённой границей.');
   }else if(from===1870){
    thematic('Papal States / Kingdom of Italy (1870 transition; source footprint)',
     'Папская область / Королевство Италия (переходный 1870 год)',
     'Italian troops occupied Rome in September 1870; royal incorporation followed in October. No complete-year Papal sovereign polygon is valid.',
     'Рим занят итальянскими войсками в сентябре 1870 года, включение в Королевство Италия оформлено в октябре. Папского суверенитета на весь год не было.');
   }else if(from>=1871){
    r={...r,geometryStatus:'rejected',nameStatus:'reviewed'};
    note('The Papal States ceased to exist as a territorial state in 1870. Any later source polygon in its name must not be displayed as a sovereign territory.',sources,
     'После 1870 года Папская область не существовала как отдельное территориальное государство; позднюю заливку по этому имени отклоняем.');
   }
  }

  if(base.role==='polity'&&base.sourceName==='Greenland'&&from>=1721&&to<=1900){
   r={...r,name:'Greenland (partial Danish colonial coastal source outline)',
    nameRu:'Гренландия (частичный прибрежный колониальный контур)',nameStatus:'reviewed'};
   note('A small coastal source polygon cannot represent the geographical extent of all Greenland. The 1933 Permanent Court ruling upheld the Danish title; the outline cannot decide historic sovereignty for regions it omits.',
    ['https://law.justia.com/cases/foreign/international/1933-pcij-series-a-b-no-53.html','https://www.danishmuseum.org/exhibition/greenland-2/'],
    'Исходник отображает небольшой участок побережья, а не границу всего острова; это не отменяет датских притязаний. Постоянная палата международного правосудия в 1933 году признала датский титул.');
  }
  if(base.role==='polity'&&base.sourceName==='Denmark-Norway'&&from<1814){
   r={...r,name:'Denmark–Norway (composite realm, source extent unverified)',
    nameRu:'Дания — Норвегия (составная монархия, контур не проверен)',nameStatus:'reviewed'};
   note('The composite monarchy had two kingdoms and North Atlantic dependencies; do not treat a map of metropolitan Scandinavia as like-for-like with all possessions. The 1814 Treaty of Kiel separated Norway while Denmark retained Greenland, Iceland and the Faroe Islands.',
    ['https://www.regjeringen.no/en/the-government/previous-governments/historiske-artikler/offices/the-establishing-of-the-norwegian-state/id410040/','https://www.worldcourts.com/pcij/eng/decisions/1933.04.05_greenland.htm'],
    'Составная монархия двух королевств включала североатлантические владения. Кильский мир 1814 года отделил Норвегию; Гренландия, Исландия и Фареры остались у Дании. Контуры требуют сопоставимого охвата.');
  }
  if(base.role==='polity'&&base.sourceName==='Estonia'&&from>=1920&&to<1940){
   r={...r,name:'Estonia (1920 Tartu treaty border; unverified map polygon)',
    nameRu:'Эстония (граница Тартуского мира, исходный контур не подтверждён)',nameStatus:'reviewed'};
   note('The 1920 eastern treaty boundary included Petseri County and territory east of Narva. The later modern border cannot silently replace its 1920–1938 extent.',
    ['https://vm.ee/en/tartu-peace','https://www.vm.ee/en/news/tartu-peace-treaty-2-february-1920'],
    'Тартуский мир 2 февраля 1920 года установил границу с Печорским краем и землями за Нарвой. Современный контур не доказывает границы 1920–1938 годов.');
  }
  if(base.role==='polity'&&['Paraguay','Bolivia'].includes(base.sourceName)&&from<1939){
   const py=base.sourceName==='Paraguay';
   const chaco='https://www2.mre.gov.py/cndl/index.php/institucional/memoria-final-de-la-cndl/tratado-de-paz-amistad-entre-las-republicas-de-bolivia-y-paraguay';
   const pacific='https://api.icj-cij.org/sites/default/files/case-related/153/153-20181001-SUM-01-00-EN.pdf';
   if(from<1938){
    const coast=from<1879?'Pacific coast before the Chilean invasion':from<1904?'coast under Chilean occupation, prior to 1904 treaty':'post-1904 coastline';
    r={...r,name:py?'Paraguay (Chaco border disputed before 1938)':'Bolivia ('+coast+'; Chaco border disputed)',
     nameRu:py?'Парагвай (спорная граница Чако до 1938 года)':from<1879?'Боливия (до оккупации берега; Чако спорный)':from<1904?'Боливия (побережье занято Чили; Чако спорный)':'Боливия (после договора 1904 года; Чако спорный)',
     nameStatus:'reviewed'};
    note('The Bolivia–Paraguay Chaco frontier was not agreed until the 1938 treaty/arbitration. Bolivia lost de facto control of its Pacific coast in the 1879 war and concluded a peace treaty with Chile in 1904. The imported area is not a verified historical frontier.',
     [chaco,'https://history.state.gov/historicaldocuments/frus1932v05/d8',pacific],
     'Граница Чако до договора 21 июля 1938 года была предметом спора Боливии и Парагвая; у Боливии также менялись контроль и правовой статус побережья после 1879 года и договора 1904 года.');
   }else if(from===1938){
    r={...r,name:py?'Paraguay (Chaco treaty transition 1938)':'Bolivia (Chaco treaty transition 1938)',
     nameRu:py?'Парагвай (договор Чако, переходный 1938 год)':'Боливия (договор Чако, переходный 1938 год)',nameStatus:'reviewed'};
    note('The July 1938 treaty and subsequent arbitral ruling determined the Chaco border. A single imported calendar-year polygon is not a surveyed pre/post-treaty demarcation.',
     [chaco,'https://history.state.gov/historicaldocuments/frus1938v05/d148'],
     'Договор 21 июля 1938 года и последующий арбитраж завершили спор о Чако; единый годовой контур не показывает дату смены фактического контроля.');
   }
  }
  if(base.role==='polity'&&base.sourceName==='New Hebrides'&&from>=1906&&to<1980){
   r={...r,name:'New Hebrides (Anglo-French Condominium)',
    nameRu:'Новые Гебриды (англо-французский кондоминиум, не независимое государство)',nameStatus:'reviewed'};
   note('Joint British-French governance under the 1906 convention, reinforced by the 1914 protocol ratified in 1922, not an independent sovereign country in 1938.',
    ['https://cdn.nationalarchives.gov.uk/documents/migrated-archives-5-guidance.pdf','https://natlib.govt.nz/records/22188976'],
    'С 1906 года англо-французский кондоминиум, дополненный протоколом 1914 года, ратифицированным в 1922 году. В 1938 году это было совместное колониальное управление, а не независимое государство.');
  }
  if(base.role==='polity'&&base.sourceName==='Czechoslovakia'&&from===1938){
   r={...r,name:'Czechoslovakia (1938 Munich border transition)',
    nameRu:'Чехословакия (Мюнхенский кризис 1938 года; граница переходная)',nameStatus:'reviewed'};
   note('The September 1938 Munich Agreement and subsequent territorial cessions changed national boundaries during the calendar year; one year-wide source outline cannot prove a single fixed frontier.',
    ['https://encyclopedia.ushmm.org/content/en/article/czechoslovakia','https://history.state.gov/milestones/1937-1945/munich'],
    'Мюнхенское соглашение сентября 1938 года изменило границы Чехословакии; годовой полигон не является проверенной линией до и после изменений.');
  }
  if(base.role==='polity'&&base.sourceName==='Rattanakosin Kingdom'&&to<=1900){
   r={...r,name:from>=1893?
    'Siam (Rattanakosin after 1893 Mekong treaty; tributary frontiers uncertain)':
    'Siam (Rattanakosin before 1893 Mekong treaty; tributary frontiers uncertain)',
    nameRu:from>=1893?'Сиам (после договора 1893 года; границы даннических владений спорные)':
     'Сиам (до договора 1893 года; границы даннических владений спорные)',
    nameStatus:'reviewed'};
   note('Direct Siamese administration, suzerainty and tributary relations were not identical sovereign boundaries. French expansion in 1893, later French treaties in 1907 and British treaty in 1909 redefined parts of the region; the source map is not cadastral proof.',
    ['https://www.dur.ac.uk/media/durham-university/research-/research-centres/ibru-centre-for-borders-research/maps-and-databases/publications-database/Boundary--Territory-Briefings-%28Vol.-2-no.-6%29.pdf','https://tile.loc.gov/storage-services/master/frd/frdcstdy/th/thailandcountrys00lepo/thailandcountrys00lepo.pdf'],
    'Даннические связи и прямое управление Сиама не образовывали одну достоверную границу; договоры с Францией и Британией изменяли статус зависимых владений. Точный контур не восстановлен.');
  }
  if(base.sourceIndex===9759&&from>=1791){r={...r,sourceMemberOf:base.memberOf,memberOf:[]};note('The surviving source components were duplicated in metropolitan France or under British occupation after the 1793 conquest. The historic French claim did not establish French administration until restoration in 1816–17.',[INDIA_OCCUPATION,INDIA_HISTORY],'Сохранившиеся компоненты дублировались в записи метрополии либо находились под британской оккупацией после захвата 1793 г. Французские притязания не означали французского управления до фактического возвращения в 1816–1817 гг.');}
  if(FRENCH_INDIA_GROUPS.includes(base.sourceIndex)){r={...r,sourceComponents:base.components,components:r.components.filter(n=>n!=='French India')};if(!r.components.length)r={...r,geometryStatus:'rejected'};note('Remove the obsolete India component label: the source composite either already includes the settlements in its metropolitan record or represents the period of British occupation. Comoro island claims are independently unresolved.',[INDIA_OCCUPATION,INDIA_HISTORY,comoroTraditionalRegions],'Устранена устаревшая ссылка на Индию: поселения уже включены в запись метрополии либо находились под британской оккупацией. Притязания на Коморские острова рассматриваются отдельно.');}
  if(base.sourceIndex===12755&&from>=1940){r={...r,sourceComponents:base.components,components:r.components.filter(n=>n!=='Netherlands'),nameRu:'Нидерландские владения (метрополия оккупирована)'};note('The German invasion in May 1940 led to occupation of the metropolis and the Dutch government in exile. The colonial aggregate does not establish continued Dutch effective control in Europe.',[DUTCH_1940],'После немецкого вторжения в мае 1940 г. метрополия находилась под оккупацией, нидерландское правительство — в изгнании. Колониальный контур не означает сохранения фактического контроля в Европе.');}
  if(base.sourceIndex===8648){r={...r,sourceMemberOf:base.memberOf,memberOf:[],geometryStatus:'rejected'};note('Both imported American polygons represent Dutch settlements, not Portugal; restored separately by region.',[DUTCH_GUYANA,DUTCH_HUDSON],'Оба американских контура относятся к нидерландским поселениям, не к Португалии; восстановлены отдельно по регионам.');}
  if(base.sourceIndex===8663){r={...r,sourceComponents:base.components,components:r.components.filter(n=>n!=='Portuguese Empire')};note('The American polygons are Dutch settlements, not the Portuguese Empire. The surviving aggregate contains only the contemporary Portuguese Ceylon and colonial records.',[DUTCH_GUYANA,DUTCH_HUDSON],'Американские контуры относятся к нидерландским поселениям, не к Португальской империи. В сводном слое остаются только португальский Цейлон и колонии того же года.');}
  if([6924,7269].includes(base.sourceIndex)&&from>=1459){r={...r,sourceMemberOf:base.memberOf,memberOf:r.memberOf.filter(n=>n!=='(Holy Roman Empire)')};note('The source imperial overlay now represents minor states only. Florence and Milan remain autonomous Italian states in the post-Lodi system; this cartographic link is not a determination that all imperial legal claims ended in 1459.',[ITALIAN_AUTONOMY],'Исходный имперский слой теперь охватывает только малые государства. Флоренция и Милан сохраняют автономию в послелодийской системе; удаление связи со слоем не означает прекращения всех имперских юридических притязаний в 1459 г.');}
  if(DUTCH_HOLLAND_METRO.includes(base.sourceIndex)&&from>=1807){r={...r,entityId:identity('reviewed-polity','kingdom-of-holland'),sourceMemberOf:base.memberOf,memberOf:['(Kingdom of Holland)']};rename('Kingdom of Holland','Королевство Голландия',DUTCH_HOLLAND,'The Batavian Republic was replaced by the Kingdom of Holland in 1806; annexation by France followed in 1810. The annual source geometry cannot resolve the intra-year change.','Батавскую республику сменило Королевство Голландия в 1806 г.; в 1810 г. последовала аннексия Францией. Годовой контур не устанавливает границу на конкретный день.');}
  if(DUTCH_HOLLAND_GROUPS.includes(base.sourceIndex)&&from>=1807){r={...r,sourceComponents:base.components,components:r.components.map(n=>n==='Batavian Republic'?'Kingdom of Holland':n),entityId:identity('reviewed-composite','kingdom-of-holland')};rename('(Kingdom of Holland)','Королевство Голландия (сводный контур)',DUTCH_HOLLAND,'The Batavian Republic was replaced by the Kingdom of Holland in 1806; the 1810 transition is approximate.','Батавскую республику сменило Королевство Голландия в 1806 г.; переход 1810 г. показан приблизительно.');}
  if(DUTCH_HOLLAND_COLONIES.includes(base.sourceIndex)&&from>=1807){r={...r,sourceMemberOf:base.memberOf,memberOf:from<1811?['(Kingdom of Holland)']:[]};if(from>=1811)rename('Former Dutch colonial possessions (British occupation, source aggregate)','Бывшие нидерландские колониальные владения (британская оккупация; сводный контур)',DUTCH_JAVA,'British rule in Java began in 1811; the source aggregate includes other islands and overseas settlements, whose precise local control is not established.','Британское управление Явой началось в 1811 г.; сводная запись включает другие острова и поселения, точный местный контроль которых не установлен.');else note('The colonial link follows the successor Kingdom of Holland after 1806.',[DUTCH_HOLLAND],'Колониальная связь отнесена к Королевству Голландия, преемнику республики после 1806 г.');}
  if(base.sourceIndex===10835){r={...r,sourceComponents:base.components,components:[],geometryStatus:'rejected'};note('The 1811–13 source composite mixes former Dutch possessions under British occupation with unrelated Danish claims; preserve provenance but do not draw the obsolete Dutch aggregate.',[DUTCH_JAVA],'Сводный контур 1811–1813 гг. смешивает бывшие нидерландские владения под британской оккупацией с датскими притязаниями; исходная запись сохранена, политический слой скрыт.');}
  if(base.sourceIndex===11008){r={...r,entityId:identity('rejected-source','french-india-comoros-1815'),geometryStatus:'rejected'};rename('French India (misplaced Comoro source record)','Французская Индия (ошибочный исходный контур Комор)',INDIA_OCCUPATION,'The source record consists only of Comoro components and cannot show the Indian settlements returned in 1816–17.','Исходная запись содержит только контуры Комор и не показывает индийские поселения, возвращённые в 1816–1817 гг.');}
  if(from>=1830&&to<=1847&&base.sourceName==='Bourbon Kingdom of France'){
   r={...r,entityId:identity('reviewed-polity','july-monarchy'),sourceMemberOf:base.memberOf,memberOf:['(July Monarchy)']};rename('July Monarchy','Июльская монархия',JULY_CHARTER,'The July Revolution replaced Charles X with Louis-Philippe in 1830; the constitutional monarchy lasted until February 1848.','После Июльской революции 1830 г. Карла X сменил Луи-Филипп. Июльская монархия существовала до февраля 1848 г.');
  }
  if(from>=1830&&to<=1847&&base.sourceName==='(Bourbon Kingdom of France)'){
   r={...r,entityId:identity('reviewed-composite','july-monarchy'),sourceComponents:base.components,components:r.components.map(n=>n==='Bourbon Kingdom of France'?'July Monarchy':n)};rename('(July Monarchy)','Июльская монархия (сводный контур)',JULY_CHARTER,'The composite follows the July Monarchy from 1830.','Сводный контур относится к Июльской монархии с 1830 г.');
  }
  if(from>=1830&&to<=1847&&base.sourceName!=='Bourbon Kingdom of France'&&r.memberOf.includes('(Bourbon Kingdom of France)')){r={...r,sourceMemberOf:base.memberOf,memberOf:r.memberOf.map(n=>n==='(Bourbon Kingdom of France)'?'(July Monarchy)':n)};note('Colonial administrative link follows the July Monarchy.',[JULY_CHARTER],'Колониальная связь отнесена к Июльской монархии.');}
  if(base.sourceIndex===11472){r={...r,entityId:identity('reviewed-composite','french-colonial-possession-1848')};rename('(French colonial possessions, 1848)','Французские колониальные владения (1848)',SECOND_REPUBLIC_CHARTER,'Monarchy ended in February 1848; the separate source aggregate represents colonial possessions of the Second Republic.','Монархия прекратилась в феврале 1848 г.; отдельный сводный контур относится к колониям Второй республики.');}
  if(base.sourceIndex===11458){r={...r,sourceMemberOf:base.memberOf,memberOf:['(French colonial possessions, 1848)']};note('The French African territories belonged to the Second Republic following the February revolution.',[SECOND_REPUBLIC_CHARTER],'Французские владения в Африке после Февральской революции принадлежали Второй республике.');}
  if(base.sourceIndex===3861&&from===960){
   r={...r,entityId:identity('source-polity','Northern Song','Q7462'),sourceMemberOf:base.memberOf,memberOf:[]};
   rename('Northern Song','Северная Сун',SONG_REUNIFICATION,'The Later Zhou was replaced by Song in 960; the next-year source polygon is identical. The annual label denotes the transition year.','Поздняя Чжоу сменилась Сун в 960 г.; исходный контур следующего года идентичен. Годовая запись отражает переход, а не конкретный день.');
  }
  if([3863,3963].includes(base.sourceIndex)){
   const components=base.components.filter(n=>!(n in SONG_ENDS)||from<SONG_ENDS[n]);
   if(components.length!==base.components.length){r={...r,sourceComponents:base.components,components};note('Only the surviving kingdoms are included after their dated annexations by Song; the group is reconstructed from contemporaneous member components.',[SONG_REUNIFICATION,SONG_CHRONOLOGY],'После датированных присоединений к Сун в сводном слое остаются только существующие царства; объединение построено из исходных контуров того же года.');}
   if(!components.length)r={...r,geometryStatus:'rejected'};
  }
  const songEnd=songAnnexations.find(([source])=>source===base.sourceIndex);
  if(songEnd&&from>=songEnd[2]){r={...r,sourceMemberOf:base.memberOf,memberOf:[],geometryStatus:'rejected'};note('Annexed by Northern Song in '+songEnd[2]+'; source record retained but its political area is transferred to the contemporary Song record.',[SONG_REUNIFICATION,SONG_CHRONOLOGY],'Присоединено к Северной Сун в '+songEnd[2]+' г.; исходная запись сохранена, территория отнесена к записи Сун того же года.');}
  if([4821,4874,4898].includes(base.sourceIndex)){
   rename(BLOIS_UNION,'Графства Блуа и Шампань (общий правитель)',BLOIS_CHAMPAGNE,'Thibaut IV of Blois became count of Champagne in 1125 and held both until 1152. The pinned combined polygon includes Champagne; this is common rule, not abolition of the separate titles.','Тибо IV Блуаский стал графом Шампани в 1125 г. и владел обоими графствами до 1152 г. Исходный объединённый контур включает Шампань; общая власть не означает упразднение двух титулов.');
  }
  if([4776,4827,4880,4915].includes(base.sourceIndex)&&from>=1126){r={...r,sourceComponents:base.components,components:r.components.filter(n=>n!=='County of Champagne').map(n=>n==='County of Blôis'?BLOIS_UNION:n)};note('Replace the separate labels with the combined source footprint of Thibaut’s two counties.',[BLOIS_CHAMPAGNE],'Указан объединённый контур двух графств Тибо.');}
  if(base.sourceIndex===4739&&from>=1111){r={...r,sourceComponents:base.components,components:base.components.filter(n=>n!=='County of Maine')};note('Maine passed to Fulk of Anjou in 1110; remove it from the English aggregate, retaining the dated Norman England source. Normandy is separately reassigned from 1144.',[MAINE_FULK,NORMANDY_GEOFFREY],'Мэн перешёл Фульку Анжуйскому в 1110 г.; он исключён из английского сводного контура. Нормандия отдельно перераспределена с 1144 г.');}
  if(base.sourceIndex===9438&&from>=1707){r={...r,entityId:identity('source-polity','Kingdom of Great Britain','Q23666'),sourceMemberOf:base.memberOf,memberOf:['(British Empire)']};rename('Kingdom of Great Britain','Королевство Великобритания',UNION_1707,'The 1 May 1707 union created Great Britain. The contemporaneous source polygon already includes the British mainland; exact borders remain candidates.','1 мая 1707 г. образовано Королевство Великобритания. Исходный контур того же года уже включает британский остров; точные границы требуют сверки.');}
  if(base.sourceIndex===9450&&from>=1707){r={...r,sourceComponents:base.components,components:[],geometryStatus:'rejected'};note('The English aggregate was superseded by the British aggregate after the union; its member outlines are retained in the rebuilt British layer.',[UNION_1707],'После унии английское объединение заменено британским; составляющие сохранены в восстановленном британском слое.');}
  if((base.sourceIndex===9441&&from>=1707)||base.sourceIndex===9507){r={...r,sourceComponents:base.components,components:[...new Set([...base.components,'Kingdom of Great Britain',BRITISH_SUPPLEMENT])]};note('The British composite includes the contemporary metropolitan and both colonial source records, with their source parts kept separately traceable.',[UNION_1707],'Британский сводный слой включает метрополию и обе колониальные записи того же года; исходные части прослеживаются отдельно.');}
  if(base.sourceIndex===4524&&from>=1077){
   const independent=from<1116;
   r={...r,entityId:identity('reviewed-polity',independent?'mallorca-taifa':'almoravid-balearics'),sourceMemberOf:base.memberOf,memberOf:independent?base.memberOf:[]};
   rename(independent?MALLORCA_TAIFA:'Balearic Islands (Almoravid administration)',independent?'Тайфа Мальорка':'Балеарские острова (Альморавиды)',MALLORCA_HISTORY,independent?'The Balearic polity became independent after the fall of Dénia in 1076. The 1114–15 expedition and subsequent Almoravid takeover do not establish day-level borders.':'The Balearics came under Almoravid rule in 1116; the source islands remain an approximate separate administrative region, not an independent taifa.',independent?'После захвата Дении в 1076 г. Балеарские острова стали самостоятельной тайфой. Поход 1114–1115 гг. и последующая власть Альморавидов не задают границы на конкретный день.':'С 1116 г. Балеарские острова под властью Альморавидов; островной контур — приблизительная отдельная область управления, не самостоятельная тайфа.');
  }
  if([4600,4641,4705,4744].includes(base.sourceIndex)&&from>=1077){
   const obsolete=new Set(['Taifa of Alpuente','Taifa of Zaragoza','Taifa of Tortosa','Taifa of Albarracín']);
   const components=base.components.flatMap(n=>n==='Taifa of Dénia'?(from<1116?[MALLORCA_TAIFA]:[]):from>=1111&&obsolete.has(n)?[]:[n]);
   r={...r,sourceComponents:base.components,components};note('The mainland taifas were annexed and the independent island polity survived separately until the 1115–16 transition.',[DENIA_HISTORY,MALLORCA_HISTORY,TAIFA_HISTORY],'Материковые тайфы присоединены к другим государствам, отдельная островная тайфа существовала до перехода 1115–1116 гг.');
   if(!components.length)r={...r,geometryStatus:'rejected'};
  }
  if(base.sourceName==='(Spanish Empire)'&&from>=1629&&to<=1639&&base.components.includes('Iberian Union')){
   r={...r,sourceComponents:base.components,components:[...r.components,'Portuguese Ceylon']};
   note('Portuguese Ceylon retained its Portuguese administration under the shared Iberian monarch; it is a distinct component of the union-era aggregate.',ceylonEarlySources,'Португальский Цейлон сохранял португальскую администрацию при общем монархе Иберийской унии; выделен отдельной составляющей объединения.');
  }
  if(base.sourceName==='(Dutch Republic)'&&from>=1659&&to<=1795&&!r.components.includes('Dutch Ceylon')){
   r={...r,sourceComponents:base.components,components:[...r.components,'Dutch Ceylon']};
   note('The Dutch coastal possessions in Ceylon are a distinct member of this composite.',ceylonCoastalSources,'Прибрежные владения VOC на Цейлоне выделены как отдельная составляющая объединения.');
  }
  if(base.sourceName==='(Portuguese Empire)'&&from>=1658&&r.components.includes('Portuguese Ceylon')){
   r={...r,sourceComponents:base.components,components:r.components.filter(n=>n!=='Portuguese Ceylon')};
   note('Portuguese coastal rule ended in 1658; Kandy was not a Portuguese possession.',ceylonCoastalSources,'Португальское правление на побережье завершилось в 1658 году; Канди не принадлежало Португалии.');
  }
  for(const [,,start,end,name,ru,url,reason,reasonRu] of titleRules)if(from>=start&&to<=end)rename(name,ru,url,reason,reasonRu);
  const rhodesiaAuthority=rhodesiaAuthorityAt(base,from,to);
  if(rhodesiaAuthority){const {name,nameRu,review}=rhodesiaAuthority;r={...r,name,nameRu,nameStatus:'reviewed'};note(review.reason,review.sources,review.reasonRu);}

  if(from>=1416&&base.components.includes('County of Savoy')){
   r={...r,sourceComponents:base.components,components:r.components.map(n=>n==='County of Savoy'?'Duchy of Savoy':n)};
   note('Sigismund elevated the Count of Savoy to Duke on 9 February 1416. Align the historical component label with the contemporary title, without altering or validating the source overlay geometry.',['https://archiviodistatotorino.beniculturali.it/siglist/?uid=270567'],'9 февраля 1416 года Сигизмунд возвёл графа Савойского в герцогское достоинство. Исправлено название составляющей; геометрия и состав остального объединения не подтверждаются этим документом.');
  }
  if(base.sourceName==='Republic of Benin'&&base.sourceWikidata==='Q962'&&from<1990){
   const dahomey=from<1975;
   rename(dahomey?'Republic of Dahomey':"People's Republic of Benin",dahomey?'Республика Дагомея':'Народная Республика Бенин','https://www.gouv.bj/pages/histoire/','Dahomey was renamed the People’s Republic of Benin in 1975; the latter name ended in 1990.','Дагомея переименована в Народную Республику Бенин в 1975 году; с 1990 года — Республика Бенин.');
  }
  const haitiReview=haitiChronologyReview(base,from,to);
  if(haitiReview){
   r={...r,name:haitiReview.name,nameRu:haitiReview.nameRu,nameStatus:'reviewed',...(haitiReview.republic?{entityId:identity(...haitiChronologyWitness.republicIdentity)}:{})};
   note(haitiReview.reason,haitiReview.sources,haitiReview.reasonRu);
  }
  if(base.sourceIndex===13249&&from<1984)rename('Republic of Upper Volta','Республика Верхняя Вольта','https://history.state.gov/countries/burkina-faso','Upper Volta became Burkina Faso in 1984.','Верхняя Вольта переименована в Буркина-Фасо в 1984 году.');
  const cubaReview=cubaChronologyReview(base,from,to);
  if(cubaReview){
   r={...r,name:cubaReview.name,nameRu:cubaReview.nameRu,nameStatus:'reviewed',...(cubaReview.identity?{entityId:identity(...cubaReview.identity)}:{})};
   note(cubaReview.reason,cubaReview.sources,cubaReview.reasonRu);
  }
  const colombiaReview=colombiaChronologyReview(base,from,to);
  if(colombiaReview){
   r={...r,name:colombiaReview.name,nameRu:colombiaReview.nameRu,nameStatus:'reviewed',...(colombiaReview.identity?{entityId:identity(...colombiaReview.identity)}:{})};
   note(colombiaReview.reason,colombiaReview.sources,colombiaReview.reasonRu);
  }
  if(base.sourceIndex===13267&&from<1966)rename('Kingdom of Burundi','Королевство Бурунди','https://www.mae.gov.bi/histoire/','The monarchy was abolished on 28 November 1966.','Монархия упразднена 28 ноября 1966 года.');
  if(base.sourceIndex===13245&&from<1963)rename('Federation of Nigeria','Федерация Нигерия','https://sccr.gov.ng/?page_id=119','The republic constitution entered into force on 1 October 1963.','Республиканская конституция вступила в силу 1 октября 1963 года.');
  if(base.sourceIndex===13306&&from<1970)rename("People's Republic of Southern Yemen",'Народная Республика Южного Йемена','https://history.state.gov/countries/yemen','South Yemen adopted its later official name in 1970.','Южный Йемен изменил официальное название в 1970 году.');
  const albaniaReview=albaniaChronologyReview(base,from,to);
  if(albaniaReview){
   r={...r,name:albaniaReview.name,nameRu:albaniaReview.nameRu,nameStatus:'reviewed'};
   note(albaniaReview.reason,albaniaReview.sources,albaniaReview.reasonRu);
  }
  const congoReview=congoFreeStateReview(base,from,to);
  if(congoReview){
   r={...r,name:congoReview.name,nameRu:congoReview.nameRu,nameStatus:'reviewed'};
   note(congoReview.reason,congoReview.sources,congoReview.reasonRu);
  }
  const tunisiaReview=tunisiaAuthorityReview(base,from,to);
  if(tunisiaReview){
   r={...r,name:tunisiaReview.name,nameRu:tunisiaReview.nameRu,nameStatus:'reviewed'};
   note(tunisiaReview.reason,tunisiaReview.sources,tunisiaReview.reasonRu);
  }
  const burmaReview=burmaAuthorityReview(base,from,to);
  if(burmaReview){
   r={...r,name:burmaReview.name,nameRu:burmaReview.nameRu,nameStatus:'reviewed',entityId:identity(...burmaAuthorityWitness.identity)};
   note(burmaReview.reason,burmaReview.sources,burmaReview.reasonRu);
  }
  const northYemenReview=northYemenAuthorityReview(base,from,to);
  if(northYemenReview){
   r={...r,name:northYemenReview.name,nameRu:northYemenReview.nameRu,nameStatus:'reviewed'};
   note(northYemenReview.reason,northYemenReview.sources,northYemenReview.reasonRu);
  }
  if(base.sourceIndex===13371&&from<1990)rename("People's Republic of Mozambique",'Народная Республика Мозамбик','https://www.ts.gov.mz/legislacao/','The 1990 Constitution established the Republic of Mozambique.','Конституция 1990 года закрепила наименование Республика Мозамбик.');
  if(territorialResolutions.kandy.indices.includes(base.sourceIndex)){
   const d=territorialResolutions.kandy;
   assert.ok(['Portuguese Ceylon','Dutch Ceylon','British Ceylon'].includes(base.sourceName)&&from>=1629&&to<=1814);
   r={...r,name:'Kingdom of Kandy',nameRu:'Королевство Канди',nameStatus:'reviewed',entityId:identity('reviewed-polity','kingdom-of-kandy'),sourceMemberOf:base.memberOf,memberOf:[]};
   note(d.reason,d.sources,d.reasonRu);
  }
  // An archaeological civilisation or a plural collection of independent
  // poleis is not ONE sovereign state with a single historical boundary.
  // Keep the imported footprint accessible through the optional thematic
  // settlement layer, never as a merged country in the political atlas.
  // These five late source rows falsely revive the Astrakhan Khanate long
  // after its dissolution. Preserve provenance, not a sovereign footprint;
  // the actual ownership of these western steppe polygons is still open.
  if(base.role==='polity'&&base.sourceName==='Astrakhan Khanate'&&base.sourceWikidata==='Q210163'){
   const pinned={
    8903:[1642,1647,'742b78ae126d93cb73eda2217f369aa4ccc0366b65f487a1195a66a1164b166f'],
    8971:[1648,1661,'fa103a78e5dbd49e5275aa32cf4638f02c86f543c5d13ab06f74bebf2d3b91f2'],
    9079:[1662,1669,'93a37ce79d7310b38ed6f99bfc6337a0f24f5b320f5232c7b4189b188a557542'],
    9123:[1670,1762,'2c943650a24dad861f217a9aa06244619c673b2deff1a3f78751c28265040e94'],
    10015:[1763,1768,'2c943650a24dad861f217a9aa06244619c673b2deff1a3f78751c28265040e94'],
   }[base.sourceIndex];
   // 8903 is a literal repeat of Don Cossacks source 8844 (1640–1641),
   // not a later Astrakhan state. Documents establish settlements, but the
   // outline misses even the new center of Cherkassk and cannot be a border.
   // Preserve the wrong raw attribution and geometry as audited provenance;
   // only the optional settlement layer is restored for these exact six years.
   if(pinned&&base.sourceIndex===8903&&base.sourceFrom===1642&&base.sourceTo===1647&&base.geometryId===pinned[2]&&from>=1642&&to<=1647){
    r={...r,role:'settlement',sourceRole:'polity',name:'Don Cossack settlements (unverified source extent)',nameRu:'Поселения донских казаков (непроверенный ареал источника)',entityId:identity('source-polity','Don Cossacks','Q1057292'),nameStatus:'reviewed',geometryStatus:'candidate'};
    note('The Astrakhan Khanate attribution is rejected: the separate khanate ceased in 1556, and the 1643 royal charter distinguishes the Astrakhan voevodas from the Don Cossacks. Cliopatria source 8903 has exactly the same geometry as Don Cossacks source 8844 (1640–1641), including the Don settlement region. Primary correspondence documents the departure from Azov in 1642, the center at Razdory in 1643 and the transfer to Cherkassk in 1644; archival records document recruitment to the Don from 1646. This imported extent excludes the approximate locations of both Azov and Cherkassk. It is an optional thematic source range only, not a sovereign boundary, a surveyed settlement area, or evidence of uniform control. No coordinates or neighboring political polygons are changed.',
     ['https://www.prlib.ru/history/619351','https://docs.historyrussia.org/ru/nodes/345414','https://www.vostlit.info/Texts/Dokumenty/Rumanien/XV/1400-1420/Russ_Rum_II/21-40/22.htm','https://www.militera.org/books/pdf/research/kutz_ou02.pdf#page=181','https://guides.rusarchives.ru/funds/donskie-dela'],
     'Атрибуция Астраханского ханства отвергнута: оно прекратило самостоятельное существование в 1556 г., а царская грамота 1643 г. различает астраханских воевод и донских казаков. Исходная геометрия записи Cliopatria 8903 точно совпадает с контуром донских казаков 8844 за 1640–1641 гг. и включает район донских поселений. Переписка свидетельствует об оставлении казаками Азова в 1642 г., размещении центра в Раздорах в 1643 г. и его переносе в Черкасский городок в 1644 г.; архивные описи фиксируют набор людей на Дон с 1646 г. Исходный контур не включает даже приблизительные местоположения Азова и Черкасска. Поэтому это только необязательный тематический ареал источника, не суверенная граница, не съёмка площади расселения и не свидетельство единовременного контроля. Координаты и соседние политические полигоны не изменены.');
   }else if(pinned&&base.sourceFrom===pinned[0]&&base.sourceTo===pinned[1]&&base.geometryId===pinned[2]&&from>=pinned[0]&&to<=pinned[1]){
    r={...r,name:'Misattributed Astrakhan Khanate (ceased in 1556)',nameRu:'Астраханское ханство (ошибочная атрибуция после 1556 г.)',nameStatus:'reviewed',geometryStatus:'rejected'};
    note('Astrakhan Khanate ceased to exist as a separate state following its incorporation into Russia in 1556. The 1643 royal charter to Astrakhan voevodas, later administrative archives and the establishment of Astrakhan Governorate in 1717 corroborate the different institutions. The late imported polygon lies west and north of Astrakhan and does not contain its historical or modern city site; it cannot represent the extinct khanate. Its proper territorial attribution is unresolved, so this footprint is kept only as rejected provenance, without transferring land to Russia, the Kalmyk Khanate or another polity.',
     ['https://www.prlib.ru/history/619351','https://docs.historyrussia.org/ru/nodes/345415','https://guides.rusarchives.ru/funds/158/astrahanskaya-prikaznaya-palata-izba-g-astrahan','https://guides.rusarchives.ru/funds/158/astrahanskaya-gubernskaya-kancelyariya-g-astrahan'],
     'Астраханское ханство прекратило существование как отдельное государство после присоединения к России в 1556 г. Царская грамота астраханским воеводам 1643 г., документы местных органов управления и учреждение Астраханской губернии в 1717 г. подтверждают иные институты власти. Поздний исходный контур расположен западнее и севернее Астрахани и не включает ни исторический, ни современный город; он не может быть территорией исчезнувшего ханства. Его надлежащая территориальная атрибуция не установлена: контур сохранён только как отвергнутый источник, без передачи земель России, Калмыцкому ханству или иной политии.');
   }
  }
  if(base.role==='polity'&&base.sourceName==='Golden Horde'&&from>=1466){
   const sources=['https://www.cambridge.org/core/books/abs/history-of-inner-asia/rise-of-russia-the-fall-of-the-golden-horde-and-the-resilient-chaghatayids/C7BEE0D065984C4593D00F66E2724A93','https://www.cambridge.org/core/books/abs/cambridge-history-of-the-mongol-empire/golden-horde-c-12601502/194D20494453E0AC8373BE9ADFB8B8D6'];
   if(from<1502){
    r={...r,role:'settlement',sourceRole:'polity',
     name:'Great Horde (Golden Horde successor; territory unverified)',
     nameRu:'Большая Орда (наследник Золотой Орды; граница не проверена)',
     nameStatus:'reviewed'};
    note('By the mid-fifteenth century the Golden Horde had split into the Great Horde and separate Kazan, Astrakhan and Crimean khanates. The original blanket Golden Horde footprint is not a valid border for the successor Great Horde. Keep as an optional thematic source range only.',sources,
      'К середине XV века Золотая Орда распалась на Большую Орду и самостоятельные Казанское, Астраханское и Крымское ханства. Прежний общий контур не является достоверной границей Большой Орды; оставлен как тематический источник.');
   }else{
    r={...r,geometryStatus:'rejected',name:'Great Horde (ceased in 1502)',nameRu:'Большая Орда (прекратила существование в 1502 г.)',nameStatus:'reviewed'};
    note('The remaining Great Horde was defeated by the Crimean Khanate in 1502; no subsequent single Golden Horde state can inherit the old blanket regional polygon. Retained solely as rejected source provenance.',sources,
      'Большая Орда была разгромлена Крымским ханством в 1502 году. После этого исходный общий контур нельзя выдавать за государство Золотой Орды; запись оставлена лишь как отвергнутый первоисточник.');
   }
  }
  if(base.role==='polity'&&base.sourceName==='Saxons'){
   r={...r,role:'settlement',sourceRole:'polity',
    name:'Saxon peoples and regional polities (thematic area)',
    nameRu:'Саксы (народ и местные владения; не единая страна)',
    nameStatus:'reviewed'};
   note('Saxons was an ethnonym applied to separate communities and early kingdoms, not a single centralized sovereign Saxon state across this imported regional polygon. Its approximate extent is retained only as thematic geography, without inventing local frontiers.',
    ['https://www.royal.uk/anglo-saxon-kings','https://www.cambridge.org/core/books/abs/new-cambridge-medieval-history/earliest-anglosaxon-kingdoms/0F6BB7495276E8A45DE6D4464C4CC816'],
    'Саксы — название различных общностей и местных политических образований, а не единого государства с общей границей. Контур сохранён только как тематический ареал.');
  }
  if(base.role==='polity'&&base.sourceName==='Kalmar Union'){
   r={...r,role:'settlement',sourceRole:'polity',
    name:KALMAR_LABEL,
    nameRu:'Кальмарская уния (династический союз трёх королевств)',
    nameStatus:'reviewed'};
   note('Denmark, Norway and Sweden retained distinct political institutions within the Kalmar personal union; Swedish regency and intermittent separation also changed actual power. The original union outline must not substitute a single sovereign country border in 1500.',
    [KALMAR_SOURCE,'https://www.medievalists.net/2021/01/medieval-scandinavia-downfall-kalmar-union/'],
    'Дания, Норвегия и Швеция сохраняли самостоятельные королевские институты в личной унии; шведские регентства меняли фактическое управление. Исходный общий контур не должен закрашиваться как граница одной суверенной страны.');
  }
  if(base.role==='polity'&&base.sourceName==='Đại Việt'){
   const dynasticSources=['https://dash.harvard.edu/server/api/core/bitstreams/ab2dc14a-a010-4983-8f73-269b3decf81f/content','https://www.sav.sk/journals/uploads/05141107Antoschenko.pdf','https://www.ebsco.com/research-starters/history/vietnamese-civil-wars/'];
   if(from>=1527&&to<1533){
    r={...r,name:'Đại Việt (Mạc dynasty)',nameRu:'Дайвьет (династия Мак)',nameStatus:'reviewed'};
    note('Mạc Đăng Dung replaced the Lê dynasty in 1527. The restored Lê claim emerged in 1533; the source does not prove detailed 1530 frontiers.',dynasticSources,
      'Мак Данг Зунг сверг династию Ле в 1527 году; восстановленная династия Ле появилась в 1533-м. Исходный контур не подтверждает точные границы 1530 года.');
   }else if(from>=1600&&to<1787){
    r={...r,role:'settlement',sourceRole:'polity',
     name:'Đại Việt (Lê nominal unity; Trịnh–Nguyễn divided rule)',
     nameRu:'Дайвьет (номинальная власть Ле; раздел Тринь и Нгуен)',nameStatus:'reviewed'};
    note('Lê kings retained nominal sovereignty while Trịnh governed the north and Nguyễn governed the south. A blanket outline cannot establish one government’s direct rule across the whole region; preserve it only as a thematic source aggregate.',dynasticSources,
      'Номинальная власть императоров Ле не означала единого управления: севером правили Тринь, югом Нгуен. Общий контур не подтверждает границы прямой власти ни одной из сторон.');
   }else if(from>=1787&&to<1802){
    r={...r,role:'settlement',sourceRole:'polity',
     name:'Đại Việt (Tây Sơn–Nguyễn rival governments; region only)',
     nameRu:'Дайвьет (противостояние Тэйшон и Нгуен; сводный ареал)',nameStatus:'reviewed'};
    note('Tây Sơn forces and Nguyễn Ánh held rival territories; Nguyễn reunification followed in 1802. The unchanged original outline cannot be assigned to one effective administration in 1800.',dynasticSources,
     'В конце XVIII века войска Тэйшон и Нгуен Аня удерживали разные районы. Объединение страны произошло в 1802 году; исходный общий контур не означает единого управления в 1800-м.');
   }
  }
  if(base.role==='polity'&&/^shan states$/i.test(base.sourceName)){
   // The 1530 source covers several shan saopha principalities, not a
   // single sovereign Shan nation. In 1922 a colonial federation emerged,
   // but that later administrative structure cannot be backdated to 1530.
   r={...r,role:'settlement',sourceRole:'polity',
    name:'Shan principalities (unverified regional aggregate)',
    nameRu:'Шанские княжества (сводный ареал без единой границы)',
    nameStatus:'reviewed'};
   note('The Shan region was composed of separate principalities with changing Burmese, Chinese and local relationships. The Federated Shan States administrative structure dates to 1922. This imported outline cannot be read as a single independent polity in 1530; retain it only as a thematic regional distribution.',
    ['https://www.burmalibrary.org/docs21/UNDP-The_State_of_Local_Governance-Trends_in_Shan-en.pdf','https://www.cambridge.org/core/journals/modern-asian-studies/article/strategic-fluidity-expansion-by-kengtung-chiang-tung-into-siamcontrolled-lan-na-18691892/69A3FCAFB0BC04C2A325E0DBB62DD883'],
    'Шанские княжества были отдельными политическими образованиями с различными отношениями зависимости и союза. Федерация шанских государств создана в 1922 г., не в 1530-м. Исходный контур не означает существования одной независимой страны; он сохранён как тематический приблизительный ареал.');
  }
  if(base.role==='polity'&&/^greek city.states$/i.test(base.sourceName)){
   r={...r,role:'settlement',sourceRole:'polity',
    name:'Greek poleis (non-unified aggregate; outline unverified)',
    nameRu:'Греческие полисы (не единое государство; контур не подтверждён)',
    nameStatus:'reviewed'};
   note('Greek poleis were multiple distinct political units, with alliances and hegemony changing across centuries. This imported blanket region must not appear as one sovereign Greek state. Keep it only as an approximate thematic distribution, not a surveyed set of city boundaries.',
    ['https://www.metmuseum.org/essays/greek-art-in-the-archaic-period','https://www.cambridge.org/core/books/abs/greek-city-states/beyond-the-single-city/1A7CA6B3A73D72C1B622B0A688B528FC'],
    'Греческие полисы были отдельными политическими единицами, а союзы и гегемонии менялись. Импортированный сводный контур не должен отображаться как одна суверенная Греция. Он сохранён только в дополнительном тематическом слое, без претензии на точные границы городов-государств.');
  }
  if(base.role==='polity'&&/^indus valley civili[sz]ation$/i.test(base.sourceName)){
   r={...r,role:'settlement',sourceRole:'polity',
    name:'Indus / Harappan civilisation (archaeological distribution)',
    nameRu:'Индская (хараппская) цивилизация (археологический ареал)',
    nameStatus:'reviewed'};
   note('The Indus civilisation comprises many urban and other sites; scholarship does not establish one unified sovereignty over the entire archaeological cultural distribution. Preserve the imported region in the optional thematic layer as an approximate distribution, not as an attested state border.',
    ['https://openstax.org/books/world-history-volume-1/pages/3-4-the-indus-valley-civilization','https://link.springer.com/article/10.1007/s10814-020-09147-9','https://www.harappa.com/content/harappan-state-was-it-or-wasnt-it'],
    'Индская цивилизация охватывала множество поселений. Единого доказанного суверенного государства на всём археологическом ареале исследователи не установили; существуют разные модели политической организации. Исходная геометрия сохранена только в дополнительном тематическом слое как приблизительная область, а не как граница государства.');
  }
  if(base.role==='polity'&&base.sourceName==='Viking settlements'){
   r={...r,role:'settlement',sourceRole:'polity',nameRu:'Поселения скандинавов (викингов)',nameStatus:'reviewed'};
   note('The source aggregates settlements of different Norse communities, across different rulers and periods. Preserve the source footprint in a thematic layer, not as a single sovereign polity. Exact settlement extent and chronology still require independent review.',['https://www.metmuseum.org/pt/essays/the-vikings-780-1100','https://en.natmus.dk/historical-knowledge/denmark/prehistoric-period-until-1050-ad/the-viking-age/power-and-aristocracy/magnates-and-kings/'],'Исходник объединяет поселения разных скандинавских общин, правителей и эпох. Контур сохранён в тематическом слое расселения, а не как единое государство. Точные размеры и датировки поселений требуют отдельной сверки.');
  }
  if((base.sourceIndex===9410||base.sourceIndex===9553)&&from>=1707){
   const supplemental=base.sourceIndex===9410;
   r={...r,name:supplemental?'British colonial possessions (supplemental source record)':'British settlements in India (source aggregate)',nameRu:supplemental?'Британские колониальные владения (дополнительный контур)':'Британские поселения в Индии (сводный контур)',nameStatus:'reviewed',entityId:identity('reviewed-polity',supplemental?'british-colonial-supplement-9410':'british-indian-settlements-9553')};
   if(supplemental)r={...r,sourceMemberOf:base.memberOf,memberOf:['(British Empire)']};
   note('The 1707 Acts of Union created Great Britain; these are surviving source records for British possessions, not a separate English colonial empire. Exact remaining extents and archival group associations are unverified.',['https://www.parliament.uk/about/living-heritage/evolutionofparliament/legislativescrutiny/act-of-union-1707/'],'После образования Великобритании в 1707 году эти записи относятся к британским владениям, а не к отдельной английской колониальной империи. Оставшиеся границы и архивные связи требуют проверки.');
  }
  if(base.sourceIndex===10461&&from>=1803&&to<=1805){
   r={...r,name:'British Cape Colony (inactive source record)',nameRu:'Капская колония — исходная запись без действующего британского контура',nameStatus:'reviewed',sourceMemberOf:base.memberOf,memberOf:[]};
   note('The Cape was governed by the Batavian Republic in 1803–1805; only the separately restored Sierra Leone settlement was British.',[capeSource],'В 1803–1805 гг. Капская колония управлялась Батавской республикой; британское поселение Сьерра-Леоне выделено отдельно.');
  }
  if(base.sourceIndex===7187&&from>=1454){
   r={...r,name:'Byzantine remnants (unverified source aggregate)',nameRu:'Остаточные византийские территории (непроверенный сводный контур)',nameStatus:'reviewed',entityId:identity('reviewed-polity','byzantine-remnants-7187')};
   if(from>=1462)r.geometryStatus='rejected';
   note('Constantinople fell in 1453, Morea in 1460 and Trebizond in 1461. Remaining source components cannot be identified as a surviving Byzantine empire; after 1461 the unidentified remnant is rejected for drawing and retained for separate attribution.',['https://www.ime.gr/chronos/10/en/p/pb9/pb9c.html'],'Константинополь пал в 1453 году, Морея — в 1460, Трапезунд — в 1461. Оставшиеся компоненты источника не представляют сохранившуюся Византийскую империю; с 1462 года неопознанный остаток исключён из отрисовки, исходник сохранён для атрибуции.');
  }
  if(base.role==='polity'&&base.sourceName==='Teotihuacan'){
   // A state capital is not a verified frontier. Teotihuacan held real
   // political power, but the source's vast unchanged polygon includes
   // archaeological influence as well as possible control. Never paint it
   // as a surveyed sovereign territory. Preserve it as optional context.
   r={...r,role:'settlement',sourceRole:'polity',
    name:'Teotihuacan (city and influence zone; outline unverified)',
    nameRu:'Теотиуакан (город и зона влияния; граница не установлена)',
    nameStatus:'reviewed'};
   const evidence=[
    'https://www.metmuseum.org/toah/ht/06/cam.html',
    'https://www.cambridge.org/core/books/abs/ancient-teotihuacan/interesting-times-teotihuacan-comes-apart-and-a-new-story-begins-550-ce-and-after/21338750E61C3AE3BCE97A8B4BB269D6',
    'https://www.cambridge.org/core/journals/radiocarbon/article/refining-ceramic-chronology-and-epiclassic-reoccupation-at-la-ventilla-teotihuacan-using-trapezoidal-bayesian-modeling/2DD984699F1C4531D949944A84371529'
   ];
   if(from>=651){
    r={...r,geometryStatus:'rejected'};
    note('Teotihuacan governing institutions collapsed approximately 550–650 CE. Later habitation does not establish a surviving state with the identical polygon. Suppress unsupported political fill after 650, preserve the archaeological record.',evidence,'Политическая система Теотиуакана распалась приблизительно в 550–650 годах. Более позднее население не подтверждает прежнее государство с тем же контуром. После 650 года политическая заливка отклонена; археологическая история сохраняется.');
   }else if(from>=550){
    note('The date of the political collapse around 550–650 CE remains approximate; a fixed sovereign frontier is not established.',evidence,'В 550–650 годах политическая система переживала распад с неопределённой точной датой; неизменная государственная граница не подтверждена.');
   }else{
    note('Archaeological influence and exact direct state administration differ: the imported regional polygon is not a surveyed political frontier.',evidence,'Археологическое влияние и прямое политическое управление не тождественны; исходный региональный полигон не является исторически измеренной границей.');
   }
  }
  if(base.role==='polity'&&base.sourceName==='Sultanate of Malacca'&&from>=1529){
   r={...r,geometryStatus:'rejected'};
   note('Melaka fell in 1511 and the successor Johor sultanate was founded in 1528. Post-1528 contours labelled as the old Malacca polity require independent attribution to their actual successor states or colonial authorities. Retain the source record but do not draw it as a continuing Malacca Sultanate.',['https://kemahkotaan.johor.gov.my/pengenalan/sejarah-kesultanan-johor/?lang=en','https://www.malaysia.gov.my/en/government/learn-about-malaysia/malaysian-history'],'Малакка пала в 1511 году, султанат-преемник Джохор основан в 1528 году. Контуры после 1528 года, подписанные как старый Малаккский султанат, требуют отдельной атрибуции. Исходные данные сохранены, неверная политическая принадлежность исключена из отрисовки.');
  }
  if(base.sourceIndex===9806){
   r={...r,geometryStatus:'rejected'};
   note('The Malacca Sultanate centred on Melaka ended in 1511. This eighteenth-century source footprint spans distinct parts of Java, Sumatra and the Malay Peninsula and cannot be attributed to that polity. Preserve the raw source for reassignment; do not substitute a modern border or invent another state.',['https://ipim.jmm.gov.my/sites/default/files/file1p1m/Buku%20Teks%20Sejarah%20Tingkatan%202.pdf','https://www.malaysia.gov.my/en/government/learn-about-malaysia/malaysian-history'],'Малаккский султанат с центром в Малакке прекратил существование в 1511 году. Этот контур XVIII века объединяет части Явы, Суматры и Малаккского полуострова и не может принадлежать данному государству. Исходная запись сохранена для раздельной атрибуции; современные границы не подставлены.');
  }
  if(base.sourceIndex===9986){
   r={...r,name:'Kingdom of Naples (Bourbon)',nameRu:'Неаполитанское королевство (Бурбоны)',nameStatus:'reviewed',entityId:identity('reviewed-polity','bourbon-naples')};
   note('Ferdinand IV of Bourbon reigned from 1759; the 1762–1798 source revision belongs to Bourbon Naples, not the Napoleonic kingdom. Its territorial extent remains unverified.',['https://www.treccani.it/enciclopedia/ferdinando-i-di-borbone-re-delle-due-sicilie_%28Dizionario-Biografico%29/'],'В 1762–1798 годах Неаполем правил Фердинанд IV из династии Бурбонов, а не наполеоновская династия. Контур требует независимой проверки.');
  }
  for(const rule of exclusionsFor(base.sourceIndex,from,derived))note(rule[4]+' Only identified source components were removed; coverage and remaining borders are unverified.',[rule[6]],rule[5]+' Остальные границы и полнота покрытия требуют проверки.');
  if(base.sourceName==='First Hellenic Republic'&&base.sourceWikidata==='Q528546'&&from>=1832){
   const republic=from>=1924&&from<1935;
   r={...r,name:republic?'Second Hellenic Republic':'Kingdom of Greece',nameRu:republic?'Вторая Греческая республика':'Королевство Греция',nameStatus:'reviewed',entityId:republic?identity('reviewed-polity','second-hellenic-republic'):identity('source-polity','Kingdom of Greece','Q209065')};
   note('Greece became a kingdom in 1832, a republic in 1924 and restored the monarchy in 1935. The historical extent remains a candidate.',[GREEK_REGIMES,'https://200years.mfa.gr/international-treaties/'],'В 1832 году образовано Греческое королевство, в 1924 провозглашена Вторая республика, в 1935 восстановлена монархия. Границы требуют отдельной проверки.');
  }
  if(base.sourceName==='Denmark-Norway'&&base.sourceWikidata==='Q62651'&&from>=1814){
   r={...r,name:base.sourceIndex===12846?'Faroe Islands (Danish territory)':'Denmark',nameRu:base.sourceIndex===12846?'Фарерские острова (территория Дании)':'Дания',nameStatus:'reviewed',entityId:base.sourceIndex===12846?identity('reviewed-polity','faroe-islands-danish-territory'):identity('source-polity','Denmark','Q350186')};
   note('Denmark and Norway separated in 1814; the source geometry is not the former dual monarchy.'+(base.sourceIndex===12846?' This record contains only the Faroe Islands, not mainland Denmark.':''),[DENMARK_SEPARATION,KIEL_TREATY],'Датско-норвежская уния распалась в 1814 году. Исходный контур не представляет прежнюю двойную монархию.'+(base.sourceIndex===12846?' Здесь только Фарерские острова, без материковой Дании.':''));
  }
  if(base.sourceName==='United Arab Republic'&&base.sourceWikidata==='Q170468'&&from>=1971){
   r={...r,name:'Arab Republic of Egypt',nameRu:'Арабская Республика Египет',nameStatus:'reviewed',entityId:identity('source-polity','Arab Republic of Egypt','Q79')};
   note('Egypt retained the name United Arab Republic after Syria withdrew, but changed its official name in 1971.',[EGYPT_UAR],'После выхода Сирии Египет сохранял название ОАР, но в 1971 году изменил официальное название.');
  }
  if(base.sourceName==='New France'&&base.sourceWikidata==='Q170604'&&from>=1763){
   r={...r,name:base.sourceIndex===10325?'Saint Pierre and Miquelon':'French colonial possessions (source aggregate)',nameRu:base.sourceIndex===10325?'Сен-Пьер и Микелон':'Французские колониальные владения (сводный контур)',nameStatus:'reviewed',entityId:identity('reviewed-polity',base.sourceIndex===10325?'saint-pierre-miquelon':'french-colonial-possessions-aggregate')};
   note('After the 1763 cessions the source combines separate French colonial possessions in the Caribbean, Africa and elsewhere; it is not New France. Remaining borders need independent review.',[FRENCH_CESSIONS],'После уступок 1763 года исходник объединяет отдельные французские колонии в Карибском море, Африке и других регионах, а не Новую Францию. Остальные границы требуют проверки.');
  }
  if(base.sourceName==='New Netherland'&&base.sourceWikidata==='Q382593'&&from>=1675){
   r={...r,name:'Dutch Caribbean and Guiana possessions (source aggregate)',nameRu:'Нидерландские владения в Карибском море и Гвиане (сводный контур)',nameStatus:'reviewed',entityId:identity('reviewed-polity','dutch-caribbean-guiana-aggregate')};
   note('New Netherland in North America was ceded to England in 1674. The surviving source components are Caribbean and Guiana possessions, not New Netherland; their changing control still requires review.',['https://www.nps.gov/parkhistory/online_books/acad/wabanaki_peoples_vol1.pdf'],'Новые Нидерланды в Северной Америке уступлены Англии в 1674 году. Оставшиеся контуры относятся к Карибскому морю и Гвиане, а не к Новым Нидерландам; смена власти на них требует проверки.');
  }
  if(base.sourceName==='British Gold Coast'&&base.sourceWikidata==='Q503623'&&from>=1905){
   const nigeria=from>=1958;
   r={...r,name:nigeria?(from>=1960?'Federation of Nigeria':'British Nigeria'):'British West African territories (Gold Coast and Nigeria)',nameRu:nigeria?(from>=1960?'Федерация Нигерия':'Британская Нигерия'):'Британские владения в Западной Африке (Золотой Берег и Нигерия)',nameStatus:'reviewed',entityId:identity('reviewed-polity',nigeria?(from>=1960?'nigeria-independence-transition':'british-nigeria'):'british-gold-coast-nigeria-aggregate')};
   if(from>=1960)r={...r,sourceMemberOf:base.memberOf,memberOf:base.memberOf.filter(n=>n!=='(British Empire)')};
   note('This source record also includes the disconnected outline of Nigeria; Gold Coast became Ghana in 1957 and Nigeria became independent in 1960. The Nigeria boundary remains unverified.',[SURINAME_SOURCE],'Исходная запись включает отдельный контур Нигерии. Золотой Берег стал Ганой в 1957 году, Нигерия получила независимость в 1960. Границы Нигерии требуют проверки.');
  }
  if(base.sourceIndex===13232){
   r={...r,name:'British African and Arabian possessions (source aggregate)',nameRu:'Британские владения в Африке и Аравии (сводный контур)',nameStatus:'reviewed'};
   note('The source is not merely East Africa; it includes multiple disconnected territories and two merged mainland polygons. The remaining mainland components mix territories with different independence dates and are not a verified colonial boundary; reconstruct separately.',[SURINAME_SOURCE],'Исходник не ограничен Восточной Африкой: есть отдельные владения и два слитных материковых контура. В оставшихся материковых контурах смешаны территории с разными датами независимости; необходима отдельная реконструкция границ.');
  }
  if(base.sourceIndex===13265){
   if(from<1964){r={...r,name:'Tanganyika',nameRu:'Танганьика',nameStatus:'reviewed',entityId:identity('reviewed-polity','tanganyika')};note('Before the union of April 1964, mainland Tanganyika and Mafia Island formed the separate country of Tanganyika. Mafia is transferred from the same-year island source record.',[TANZANIA_UN],'До объединения в апреле 1964 года материковая Танганьика и остров Мафия составляли отдельное государство. Контур Мафии перенесён из островной записи того же года.');}
   else note('Tanganyika and Zanzibar united in April 1964; the three original island components from the now-defunct separate Zanzibar record are restored in this mainland record. Remaining borders are unverified.',[TANZANIA_UN],'Танганьика и Занзибар объединились в апреле 1964 года; три исходных островных контура добавлены из отдельной записи прекратившего существование Занзибара. Остальные границы требуют проверки.');
  }
  if(base.sourceIndex===13271){
   if(from>=1964){r={...r,geometryStatus:'rejected'};note('The independent Sultanate no longer existed after the 1964 union; all three original island components are retained under Tanzania in the same-year mainland record.',[TANZANIA_UN],'После объединения 1964 года самостоятельный султанат прекратил существование; все три исходных островных контура сохранены в записи Танзании того же года.');}
   else note('Mafia Island belonged to Tanganyika; it is transferred to the same-year mainland record. Zanzibar and Pemba remain here.',[TANZANIA_UN],'Остров Мафия относился к Танганьике и перенесён в материковую запись того же года. Здесь сохранены Занзибар и Пемба.');
  }
  if(base.sourceIndex===13309){
   r={...r,name:'Seychelles (British colony)',nameRu:'Сейшельские острова (британская колония)',nameStatus:'reviewed',entityId:identity('reviewed-polity','seychelles-british-colony')};
   note('The source polygon is Mahé in the Seychelles, not the mainland East Africa Protectorate. Seychelles remained a British colony until 1976.',[SURINAME_SOURCE],'Исходный контур — остров Маэ, а не материковый протекторат Восточной Африки. Сейшелы оставались британской колонией до 1976 года.');
  }
  if(base.sourceIndex===13313){
   r={...r,geometryStatus:'rejected',sourceComponents:base.components,components:r.components.flatMap(n=>n!=='British East Africa'?[n]:from<1976?['Seychelles (British colony)']:[])};
   note('Static imperial aggregate contains territories after independence and cannot represent the changing empire. It is not displayed. The Seychelles link is retained only through 1975; an independently attributed Mahé source component now covers 1973–1975.',[SURINAME_SOURCE,'https://mfa.gov.sc/history-of-the-department-2/'],'Неизменный сводный контур империи включает территории после их независимости, поэтому исключён из отрисовки. Связь с Сейшелами сохранена до 1975 года; контур Маэ за 1973–1975 годы отдельно восстановлен.');
  }
  const frenchLiberation='https://www.cheminsdememoire.gouv.fr/fr/revue/le-retour-la-republique',frenchAfrica='https://www.cheminsdememoire.gouv.fr/sites/default/files/2020-07/fiches%20tirailleurs%20africains%20complet%2011%2003%2020.pdf',frenchConstitution='https://www.vie-publique.fr/files/rapport/pdf/301916.pdf';
  const provisionalFrance='Provisional Government of the French Republic',provisionalGroup=`(${provisionalFrance})`;
  if(base.sourceIndex===12921){r={...r,sourceMemberOf:base.memberOf,memberOf:r.memberOf.filter(n=>n!=='(Vichy France)')};note('French Africa rallied to the Allied war effort after the North African campaign and joined the Algiers committee in 1943, not Vichy.',[frenchAfrica,'https://history.state.gov/historicaldocuments/frus1943v02/d104'],'После перехода французской Африки на сторону союзников в 1943 году её нельзя считать частью режима Виши.');}
  if(base.sourceIndex===12916){r={...r,geometryStatus:'rejected',sourceComponents:base.components,components:r.components.filter(n=>n!=='French Africa')};note('The aggregate contains French Africa after its rally to the Algiers committee. The source overlay is retained but cannot be drawn as Vichy territory.',[frenchAfrica],'Сводный контур включает французскую Африку после её перехода к союзникам; как территорию Виши его показывать нельзя.');}
  if(base.sourceIndex===12932){r={...r,sourceMemberOf:base.memberOf,memberOf:r.memberOf.map(n=>n==='(Vichy France)'?provisionalGroup:n)};note('The French Committee became the Provisional Government on 3 June 1944.',[frenchLiberation],'С 3 июня 1944 года Французский комитет национального освобождения стал Временным правительством Французской Республики.');}
  if(base.sourceIndex===12941){r={...r,name:provisionalGroup,nameRu:'Временное правительство Французской Республики (французская Африка)',nameStatus:'reviewed',entityId:identity('reviewed-composite','french-provisional-government')};note('The only component is French Africa, administered by the Algiers provisional government, not Vichy.',[frenchLiberation,frenchAfrica],'Единственная составляющая — французская Африка, находившаяся под управлением Временного правительства, а не Виши; контур не является полной картой Франции.');}
  if(base.sourceIndex===12910&&from>=1944){r={...r,sourceMemberOf:base.memberOf,memberOf:r.memberOf.filter(n=>n!=='(Vichy France)')};note('Decoux retained the colonial administration under Japanese pressure until the Japanese coup of 9 March 1945. This is not a continuing territorial union with the defunct Vichy regime, nor does the source extent prove uniform effective control.', ['https://www.cheminsdememoire.gouv.fr/fr/revue/1954-la-fin-de-lindochine-francaise-0','https://history.state.gov/historicaldocuments/frus1945v06/d173'],'Колониальная администрация Деку действовала под давлением Японии до переворота 9 марта 1945 года. Это не территориальный союз с прекратившим существование режимом Виши; исходный контур не подтверждает единый фактический контроль.');}
  if([12962,12969,12970].includes(base.sourceIndex)){
   if(base.sourceIndex===12962)r={...r,name:provisionalFrance,nameRu:'Временное правительство Французской Республики',nameStatus:'reviewed',entityId:identity('reviewed-polity','french-provisional-government')};
   if(base.sourceIndex===12970)r={...r,name:provisionalGroup,nameRu:'Временное правительство Французской Республики (сводный контур)',nameStatus:'reviewed',entityId:identity('reviewed-composite','french-provisional-government'),sourceComponents:base.components,components:r.components.map(n=>n==='French Fourth Republic'?provisionalFrance:n)};
   else r={...r,sourceMemberOf:base.memberOf,memberOf:r.memberOf.map(n=>n==='(French Fourth Republic)'?provisionalGroup:n)};
   note('The Fourth Republic constitution was promulgated on 27 October 1946. In 1945 the Provisional Government remained in power; the composite is a source aggregation, not proof of effective control in Indochina.',[frenchLiberation,frenchConstitution],'Конституция Четвёртой республики обнародована 27 октября 1946 года. В 1945 году действовало Временное правительство; сводный контур не доказывает фактический контроль над Индокитаем.');
  }
  if((base.sourceIndex===13129||base.sourceIndex===13137)&&from>=1954||[13172,13165].includes(base.sourceIndex)){
   const sources=['https://peacemaker.un.org/en/node/9753','https://history.state.gov/milestones/1953-1960/dien-bien-phu','https://www.cheminsdememoire.gouv.fr/fr/14-septembre-1956-les-francais-quittent-lindochine'];
   if(base.role==='composite')r={...r,sourceComponents:base.components,components:r.components.filter(n=>n!=='French Indochina')};
   else r={...r,sourceMemberOf:base.memberOf,memberOf:[],geometryStatus:'rejected'};
   note('The 1954 Geneva agreements ended the colonial territorial union; ongoing troop deployments did not constitute French sovereignty. The former colonial mainland outline is not retained as French territory.',sources,'Женевские соглашения 1954 года прекратили территориальное объединение колоний; остававшиеся французские воинские части не означают французский суверенитет. Прежний материковый контур не отображается как Франция.');
  }
  if(delhi){
   let label=base.role==='composite'?base.components[0]:base.name;
   for(const t of delhiTransitions)if(from>=t.from&&from<=t.to&&label===t.old){
    label=t.next;
    if(base.role==='composite')r={...r,sourceComponents:base.components,components:[t.next]};
    else r={...r,name:t.next,nameRu:t.ru,nameStatus:'reviewed',entityId:identity('source-polity',t.next,t.qid)};
    note('Delhi Sultanate ruling dynasty corrected to '+t.next+'; source geometry remains unverified.',DELHI_SOURCES);
   }
   // This composite retains a stale Tughlaq label even after the Sayyid-to-Lodi transition.
   if(base.role==='composite'&&base.sourceName==='(Delhi Sultanate)'&&base.components[0]==='Tughlaq Dynasty'&&from>=1451&&to<=1452){r={...r,sourceComponents:base.components,components:['Lodi Dynasty']};note('The Lodi dynasty succeeded the Sayyids in 1451; source geometry remains unverified.',DELHI_SOURCES)}
  }
  if(base.sourceName==='Later Zhou'&&base.sourceWikidata==='Q1154556'&&to<0){r={...r,name:'Eastern Zhou',nameRu:'Восточная Чжоу',nameStatus:'reviewed',entityId:identity('reviewed-polity','eastern-zhou')};note('Ancient Zhou royal territory, not the Later Zhou dynasty of the tenth century; the reconstructed extent is unverified.',[ZHOU_SOURCE])}
  if(base.role==='composite'&&to<0&&['(Spring and Autumn States)','(Warring States China)'].includes(base.sourceName)&&base.components.includes('Later Zhou')){r={...r,sourceComponents:base.components,components:base.components.map(n=>n==='Later Zhou'?'Eastern Zhou':n)};note('Ancient Zhou component corrected; source extent is unchanged.',[ZHOU_SOURCE])}
  if(spring&&from>=-480){r={...r,sourceMemberOf:base.memberOf,memberOf:base.memberOf.map(n=>n==='(Spring and Autumn States)'?'(Warring States China)':n)};note('Membership aligned with the pinned dataset’s active chronological grouping and explicit components; this is the dataset convention, not an independently established exact period boundary.',[CHINA_GROUP_SOURCE])}
  for(const [name,qid,year,next,ru,url] of reviewedNames)if(base.sourceName===name&&base.sourceWikidata===qid&&from>=year){
   r={...r,name:next,nameRu:ru,nameStatus:'reviewed',entityId:name==='Federated Republic of Germany'?identity('source-polity',next,qid):base.entityId};
   const island=['Saint Kitts','Saint Vincent'].includes(name);
   note('Historical state name corrected; source geometry remains unverified.'+(island?' Only the main island is present in the source; other islands remain missing.':''),[url],'Уточнено историческое название. Контур ещё не проверен.'+(island?' В исходнике есть только главный остров, остальные отсутствуют.':''));
  }
  if(british&&from>=1801){
   r={...r,name:ukName(from),nameRu:from<1927?'Соединённое Королевство Великобритании и Ирландии':'Соединённое Королевство Великобритании и Северной Ирландии',nameStatus:'reviewed',entityId:identity('reviewed-polity','united-kingdom')};
   note('The 1801 union established the United Kingdom; the 1927 title distinguishes Northern Ireland. The original geometry is not independent proof of historical borders.',[UK_SOURCE],'С 1801 года — Соединённое Королевство, с 1927 года в официальном названии указана Северная Ирландия. Исторические границы требуют независимой проверки.');
   if(from>=1900&&to<=1926)note('United Kingdom proper and its overseas Empire were different geographical jurisdictions. The imported broad source footprint, especially in 1900, 1914 and 1920, is not automatically a comparable UK boundary; review detached colonial components individually.',
    ['https://tile.loc.gov/storage-services/service/gdc/gdclccn/06/01/83/18/06018318/06018318.pdf','https://www.nationalarchives.gov.uk/help-with-your-research/research-guides/colonies-dependencies-further-research'],
    'Территория самого Соединённого Королевства и владения Британской империи не совпадали. Обширный исходный контур нельзя принимать за единую подтверждённую границу Великобритании; заморские компоненты требуют раздельной сверки.');
   if(from>=2000&&to<=2023&&base.memberOf.includes('(British Empire)')){r={...r,sourceMemberOf:base.memberOf,memberOf:base.memberOf.filter(n=>n!=='(British Empire)')};note('Removed obsolete map link to an absent empire grouping; this is not a claim about Commonwealth membership.',[COMMONWEALTH])}
   if(base.sourceIndex===13305||base.sourceIndex===13684)note('UK core only: excluded disconnected non-UK territories (including Crown dependency Isle of Man); retained original UK islands and Northern Ireland. Missing or separately administered territories require separate review.',[UK_DEPENDENCIES],'Оставлены острова Великобритании и Северная Ирландия; исключены отдельные территории, не входящие в состав самого Соединённого Королевства. Контуры этих территорий требуют отдельной проверки.');
  }
  if(britishComponent&&from>=1801){r={...r,sourceComponents:base.components,components:r.components.map(n=>n==='Kingdom of Great Britain'?ukName(from):n)};note('Updated historical component name in line with the 1801 union and 1927 title.',[UK_SOURCE])}
  if(base.role==='composite'&&base.sourceName==='(British Empire)'){
   if(from>=1905&&base.components.includes('British Gold Coast')){
    r={...r,sourceComponents:base.components,components:r.components.flatMap(n=>n!=='British Gold Coast'?[n]:from<1958?['British West African territories (Gold Coast and Nigeria)']:from<1960?['British Nigeria']:[])};
    note('Aligned the component label with the corrected Gold Coast/Nigeria source grouping; remove the link in the Nigerian independence year. Composite geometry remains unverified.',[SURINAME_SOURCE]);
   }
   if(from>=1961&&from<1969&&base.components.includes('British East Africa')){r={...r,sourceComponents:base.components,components:r.components.map(n=>n==='British East Africa'?'British African and Arabian possessions (source aggregate)':n)};note('Aligned the label with the corrected source aggregate; the composite geometry remains unverified.',[SURINAME_SOURCE]);}
  }
  if(base.role==='composite'&&base.sourceName==='(Kingdom of France)'&&from>=1763&&base.components.includes('New France')){r={...r,sourceComponents:base.components,components:r.components.map(n=>n==='New France'?(from<1791?'French colonial possessions (source aggregate)':'Saint Pierre and Miquelon'):n)};note('Aligned component labels with the surviving French colonial source records after the 1763 cessions; composite geometry remains unverified.',[FRENCH_CESSIONS]);}
  if(base.sourceIndex===13708){r={...r,geometryStatus:'rejected'};note('The Commonwealth is an association of independent countries, not a territorial union of the UK and its overseas territories. This two-component overlay is not a Commonwealth map.',[COMMONWEALTH],'Содружество состоит из независимых государств. Контур только Великобритании и её заморских территорий не является картой Содружества.')}
  if(base.sourceIndex===13633){r={...r,sourceMemberOf:base.memberOf,memberOf:base.memberOf.filter(n=>n!=='(Commonwealth of Nations)')};note('Overseas territories are not individual sovereign Commonwealth member countries.',[COMMONWEALTH],'Заморские территории не являются самостоятельными государствами — членами Содружества.')}
  if(base.sourceName==='Netherlands Antilles'&&base.sourceWikidata==='Q25227'){
   if(to<1976){r={...r,name:base.sourceIndex===11004?'Dutch Caribbean possessions':'Dutch Caribbean possessions and Suriname (source aggregate)',nameRu:base.sourceIndex===11004?'Нидерландские владения в Карибском море':'Нидерландские владения в Карибском море и Суринам (сводный контур)',nameStatus:'reviewed'};note('Source combines distinct Dutch territories; it cannot be identified as the Netherlands Antilles alone. Source extent remains unverified.',[SURINAME_SOURCE])}
   else if(from<2010){
    r={...r,nameRu:'Нидерландские Антилы (неполный островной контур)',nameStatus:'reviewed'};
    note('Suriname was independent from 1975. The source Saint Martin polygon crosses into French Saint-Martin and is excluded. Curaçao and Bonaire remain as generalized source outlines. '+(from>=1986?'Aruba is shown separately after its withdrawal on 1 January 1986.':'Aruba remains in this group through 1985.')+' Sint Maarten, Saba and Sint Eustatius have geographical markers pending usable dated outlines.',
      [SURINAME_SOURCE,DUTCH_TRANSITIONS,ANTILLES_MAP_1989,SAINT_MARTIN_BORDER],
      'В заливке сохранены генерализованные исходные контуры Кюрасао и Бонайре. '+(from>=1986?'Аруба показана отдельно после выхода из Антил 1 января 1986 года.':'Аруба входит в эту запись по 1985 год включительно.')+' Контур Сен-Мартена заходил на французскую территорию. Синт-Мартен, Саба и Синт-Эстатиус обозначены ориентирами до восстановления датированных контуров. Суринам получил независимость в 1975 году.');
   }
   else {r={...r,geometryStatus:'rejected'};note('Netherlands Antilles dissolved on 10 October 2010. A single former-country polygon is not a valid reconstruction of the successor territories; the 2010 transition and later years need separate dated polygons.',[DUTCH_SOURCE,DUTCH_TRANSITIONS],'Нидерландские Антильские острова распущены 10 октября 2010 года. Нужны отдельные датированные контуры территорий-преемников.')}
  }
  if(base.sourceName==='Estado Novo'&&base.sourceWikidata==='Q824489'){
   if(to<1933){r={...r,name:'Portugal (military dictatorship)',nameRu:'Португалия (военная диктатура)',nameStatus:'reviewed'};note('The Estado Novo constitution dates to 1933; preceding military dictatorship is a distinct regime. Source extent includes colonial areas and remains unverified.',[PORTUGAL_SOURCE])}
   else if(from>=1979){r={...r,geometryStatus:'rejected'};note('The source polygon is Cabinda, an integral part of Angola from independence in 1975, not the defunct Portuguese Estado Novo.',[PORTUGAL_SOURCE,CABINDA_SOURCE],'Кабинда входит в состав Анголы с момента независимости в 1975 году, а не в состав прекратившего существование португальского режима.')}
   else if(from>=1974){r={...r,name:'Portugal',nameRu:'Португалия',nameStatus:'reviewed',entityId:identity('source-polity','Portugal','Q45')};note('Estado Novo ended on 25 April 1974; retain only mainland Portugal, the Azores and Madeira from the same source record. Overseas transition territories require separate reconstruction.',[PORTUGAL_SOURCE,PORTUGAL_CONSTITUTION],'Режим Нового государства завершился 25 апреля 1974 года. Сохранён контур материковой Португалии, Азорских островов и Мадейры; заморские территории переходного периода требуют отдельной реконструкции.')}
  }
  if(base.sourceIndex===13399&&from>=2000){note('Macao reverted to Chinese sovereignty on 20 December 1999. Excluded the Macao polygon from the Portuguese state in the following full years, without altering the European outlines.',[MACAO_SOURCE],'Макао передан Китаю 20 декабря 1999 года. С 2000 года его контур исключён из Португалии; европейские контуры сохранены.')}
  if(base.sourceIndex===13659)note('Cabinda component restored from the same-year archival record incorrectly labelled Estado Novo; exact source coordinates preserved. The Angolan border remains a candidate.',[CABINDA_SOURCE],'Кабинда восстановлена в контуре Анголы из ошибочно подписанной записи того же года. Координаты исходника сохранены; границы требуют независимой проверки.');
  // Only reconcile names with exact pinned-source evidence; do not infer missing borders.
  const replaceComponent=(old,next)=>{r={...r,sourceComponents:base.components,components:r.components.map(n=>n===old?next:n)};note('Component label aligned with the simultaneously active record, without inferring territorial changes.',[CHINA_GROUP_SOURCE])};
  if(base.sourceIndex===7783&&from>=1516)replaceComponent('House of Habsburg','Habsburg Monarchy');
  if(base.sourceIndex===5295&&from>=1210)replaceComponent('Angevin Empire','Kingdom of England');
  if(base.role==='composite'&&base.sourceName==='(Kalmar Union)'&&base.components.includes('Kalmar Union')){
   r={...r,sourceComponents:base.components,components:r.components.map(n=>n==='Kalmar Union'?KALMAR_LABEL:n)};
   note('Link to the year-effective thematic record of the union, without changing its geographical extent.',[KALMAR_SOURCE]);
  }
  if(base.sourceIndex===4776&&from>=1126)replaceComponent('County of Anjou','Angevins');
  if(base.sourceIndex===4678&&from>=1094){r={...r,sourceComponents:base.components,components:[...r.components,'County of Champagne']};note('Active County of Champagne explicitly identifies this composite in the source; its reciprocal component label was missing. Geometry is unchanged.',[CHINA_GROUP_SOURCE])}
  if(base.components.includes('British Cape Colony')&&from>=1797&&to<=1884){
   const names=[from<1808?capeTerritories.company.name:capeTerritories.sierra.name,...(from>=1811?[capeTerritories.seychelles.name]:[]),...(from>=1820?[capeTerritories.gambia.name]:[])];
   const components=r.components.filter(n=>!(from>=1803&&to<=1805&&n==='British Cape Colony'));
   r={...r,sourceComponents:base.components,components:[...new Set([...components,...names])]};
   note('Separate geographically distinct colonial administrations formerly hidden in the Cape source aggregate; their local boundaries remain approximate.',[capeSource,sierraSource,seychellesSource,gambiaSource],'Раздельно указаны колониальные администрации, ошибочно объединённые в исходной записи Капской колонии; местные границы остаются приблизительными.');
  }
  // Russia discovery artifact 15630449969: exact pinned source indices.
  // Never promote unverified archival footprints into sovereign borders.
  if(base.role==='polity'){
   const regionalLabel=(label,english,ru,urls,nonSovereign=false)=>{
    r={...r,nameRu:label,nameStatus:'reviewed',...(nonSovereign?{role:'settlement',sourceRole:base.role}:{})};
    note(english,urls,ru);
   };
   if(base.sourceIndex===7537&&base.sourceName==='Principality of Vladimir-Suzdal'&&base.sourceWikidata==='Q83546'&&base.geometryId==='bcd0232e868f3373bbe94efc5f42ace94d814c36cd16d122c53f1613f2ce2ac6'&&from===1482&&to===1486){
    regionalLabel('Северо-Восточная Русь (остаточный контур Владимиро-Суздальской земли)',
     'Dmitry Donskoi bequeathed the grand principality of Vladimir to Vasily in 1389. The pinned 1482–1486 residual outline is fully covered by the same-year Muscovite source outlines. Preserve it as thematic source evidence, not an independent principality or a newly reconstructed boundary.',
     'В 1389 г. Дмитрий Донской завещал великое княжение Владимирское Василию. Остаточный исходный контур 1482–1486 гг. полностью покрыт московскими контурами тех же лет. Он сохраняется как тематическое свидетельство источника, а не самостоятельное княжество или заново восстановленная граница.',
     ['https://dgve.igh.ru/uploads/article/file/906/DG2024-285-304.pdf','https://rgada.info/index4.php?Sk=10&T1=&page=4'],true);
   }
   if(!nogaiReview&&base.sourceName==='Small Horde'&&[9704,9318,9268,9179,9105,8808,8450,8331,8257].includes(base.sourceIndex)){
    regionalLabel('Малая Ногайская Орда (Казыев улус)',
     'The Little Nogai Horde emerged in the mid-sixteenth century; its nomadic range and changing dependencies do not establish fixed borders.',
     'Малая Ногайская Орда (Казыев улус) возникла в середине XVI века; ареал кочевий и меняющаяся зависимость не определяют точных границ.',
     ['https://tatarica.org/ru/razdely/istoriya/srednie-veka/gosudarstva/nogai-malye','https://guides.rusarchives.ru/terms/9/2584/snosheniya-rossii-s-nogayskimi-tatarami']);
   }
   if(base.sourceName==='Livonian Conference'&&[8198,7856,7777,7019].includes(base.sourceIndex)){
    regionalLabel(from>=1562?'Ливония (архивный контур после распада конфедерации)':from===1561?'Ливонская конфедерация (распад в 1561 г.)':'Ливонская конфедерация',
     'The source title refers to the Livonian Confederation; in 1561 it broke up. The former aggregate footprint does not establish successor borders or a single sovereign state.',
     'Исходная подпись относится к Ливонской конфедерации, распавшейся в 1561 г. Сводный контур не устанавливает границы владений её преемников и не означает единой государственной власти.',
     ['https://onlinelibrary.wiley.com/doi/full/10.1111/ehr.13410'],from>=1561);
   }
   if(base.sourceName==='Halych-Volhynia occupation'&&[5553,5328,5187,5131,4907,4688,4675,4625,4573,4446].includes(base.sourceIndex)){
    regionalLabel('Галицко-волынские владения (непроверенный контур источника)',
     'Galicia and Volhynia were united in 1199, followed by contested rule and reunification in 1238. The source occupation label and polygon cannot be assigned to a single sovereign polity across 1056–1240.',
     'Галич и Волынь объединены в 1199 г.; после борьбы за власть объединение восстановлено в 1238 г. Подпись об оккупации и исходный контур нельзя считать доказанной территорией единого государства в 1056–1240 гг.',
     ['https://www.encyclopediaofukraine.com/display.asp?linkpath=pagesGAGalicia6VolhyniaPrincipalityof.htm'],true);
   }
   if(base.sourceName==='Assyrian Egypt'&&[214,220].includes(base.sourceIndex)){
    regionalLabel('Ассирия и Египет (ошибочно атрибутированный контур источника)',
     'After Assyrian withdrawal in 664 BCE, Psamtik I consolidated Egypt by 656 BCE. The polygon reaching the Caucasus in 650–616 BCE cannot be treated as an Egyptian sovereign footprint.',
     'После ухода ассирийцев в 664 г. до н. э. Псамметих I объединил Египет к 656 г. до н. э. Контур, достигающий Кавказа в 650–616 гг. до н. э., не подтверждает египетский суверенитет.',
     ['https://www.metmuseum.org/essays/egypt-in-the-late-period-ca-712-332-b-c'],true);
   }
   if(base.sourceName==='Chechen Republic'&&[13490,13560].includes(base.sourceIndex)){
    regionalLabel(from>=2003?'Чеченская Республика (субъект РФ; архивный контур)':from>=2000?'Чечня (конфликт и федеральное управление; архивный контур)':from>=1994?'Чечня (самопровозглашённая Ичкерия; конфликт)':'Чечня (самопровозглашённая республика; спорный контроль)',
     'Distinguish separatist claims, actual control during war, and the legal status within the Russian Federation. The 2003 constitution defines the republic within the federation; this source polygon is not a dated control map.',
     'Необходимо различать заявления о независимости, фактический контроль во время войны и правовой статус в составе РФ. Конституция 2003 г. определяет статус республики в составе федерации. Исходный контур не является датированной картой контроля.',
     ['https://www.servat.unibe.ch/icl/cc00000_.html','https://www.everycrsreport.com/reports/RL31620.html','https://1997-2001.state.gov/background_notes/russia_0005_bgn.html'],true);
   }
   if(base.sourceIndex===7517&&base.sourceName==='Tver'){
    if(from>=1485){
     regionalLabel(from===1485?'Тверская земля (присоединение к Москве в 1485 г.)':'Тверская земля в составе Московского государства (архивный контур)',
      'The Tver elite and townspeople capitulated in September 1485. The old separate footprint is not an independent polity in 1486; the surrounding Moscow polygon already covers Tver.',
      'Тверская знать и горожане капитулировали в сентябре 1485 г. В 1486 г. отдельный старый контур не означает независимое княжество; исходный московский контур уже покрывает Тверь.',
      ['https://old.bigenc.ru/domestic_history/text/2218634','https://old.bigenc.ru/text/3042245'],true);
    }
   }
   if(base.sourceIndex===7499&&base.sourceName==='Novgorod Republic'&&from>=1478){
    regionalLabel(from===1478?'Новгородская земля (присоединение к Москве в 1478 г.)':'Новгородская земля в составе Московского государства (архивный контур)',
     'Novgorod was incorporated into Moscow in 1478. The old republic footprint cannot be presented as an independent polity after incorporation; no successor boundary is inferred.',
     'Новгород присоединён к Москве в 1478 г. Старый контур республики не является самостоятельным государством после присоединения; границы Московского государства не восстанавливаются по этому контуру.',
     ['https://encyclopaedia-russia.ru/article/moskovskoe-gosudarstvo/','https://encyclopaedia-russia.ru/article/novgorodskaya-zemlya/'],true);
   }
   if(base.sourceIndex===7747&&base.sourceName==='Pskov Republic'&&from>=1510){
    regionalLabel(from===1510?'Псковская земля (присоединение к Москве в 1510 г.)':'Псковская земля в составе Московского государства (архивный контур)',
     'Pskov was incorporated into Moscow in 1510. Preserve the source footprint only as thematic evidence, not independent sovereignty or a reconstructed Moscow border.',
     'Псков присоединён к Москве в 1510 г. Исходный контур сохраняется как тематическое свидетельство, а не самостоятельное государство или реконструированная граница Москвы.',
     ['https://niv.ru/doc/encyclopedia/bse/articles/12736/pskovskaya-feodalnaya-respublika.htm'],true);
   }
  }
  if(base.role==='polity'&&base.sourceIndex===12579&&base.sourceName==='Provisional Priamurye Government'&&base.geometryId==='65ce69fb89fe34c065b5c579bfdd6e7b45de2efc29c485b3960cbe6633565d6e'){
   const docs=['https://docs.historyrussia.org/nodes/343231','https://rgiadv.ru/news/2020-11-17-podgotovlena-ocherednaya.htm'];
   if(from>=1923){
    r={...r,name:'RSFSR (Soviet Far East)',nameRu:'РСФСР в составе СССР — Дальний Восток',nameStatus:'reviewed',entityId:identity('reviewed-territory','rsfsr-far-east-1923'),sourceMemberOf:base.memberOf,memberOf:[]};
    note('The Far Eastern Republic was incorporated into the RSFSR on 15 November 1922. In 1923 the former Priamurye source footprint is not an independent white government. Original polygon preserved as a candidate regional outline; not an independently surveyed border.',docs,'15 ноября 1922 года Дальневосточная республика вошла в РСФСР. В 1923 году исходный приамурский контур не является территорией самостоятельного белого правительства. Контур сохранён как приблизительная региональная геометрия, а не независимо восстановленная граница.');
   }else if(from===1922&&to===1922){
    r={...r,nameRu:'Временное Приамурское правительство (переходный 1922 год)',nameStatus:'reviewed'};
    note('Vladivostok was taken by the Far Eastern Republic on 25 October 1922, and incorporation into the RSFSR followed on 15 November. The source outline is not a full-year control map.',docs,'Владивосток перешёл под власть Дальневосточной республики 25 октября 1922 года; 15 ноября последовало объединение с РСФСР. Исходный контур не означает неизменную власть на протяжении всего года.');
   }
  }
  if(base.role==='polity'&&base.sourceIndex===12567&&base.sourceName==='Ottoman Empire'&&base.geometryId==='731779d47766cadd6ce35d9a4b449fb0445677c0641ba634e428f77867f66a79'){
   r={...r,name:from>=1923?'Republic of Turkey (transition year)':'Turkey (sultanate abolished in 1922)',nameRu:from>=1923?'Турция (провозглашение республики в 1923 г.)':'Турция (упразднение султаната в 1922 г.)',nameStatus:'reviewed'};
   note('The Ottoman sultanate was abolished in November 1922; the republic was proclaimed on 29 October 1923. Preserve the source outline; do not infer the treaty borders from the regime name.', ['https://www.ktb.gov.tr/EN-103933/1922.html','https://www.tbmm.gov.tr/history'],'Османский султанат упразднён в ноябре 1922 г.; республика провозглашена 29 октября 1923 г. Исходный контур сохранён; точные договорные границы не выводятся из названия режима.');
  }
  if(base.role==='polity'&&base.sourceIndex===12700&&base.sourceName==='Weimar Republic'&&base.geometryId==='1a2c235c4a5f2af9da82fed58b71f3450a1f8cae60da9008b947f41154f7b549'&&from>=1933){
   r={...r,name:from===1933?'Germany (1933 regime transition)':'Nazi Germany',nameRu:from===1933?'Германия (переход к нацистской диктатуре в 1933 г.)':'Нацистская Германия',nameStatus:'reviewed'};
   note('The parliamentary system collapsed in 1933 after Hitler was appointed chancellor on 30 January. The Weimar label is not appropriate for 1934–1935. This regime correction does not change the prewar source boundaries.', ['https://www.bundestag.de/en/parliament/history/parliamentarism/weimar','https://www.bundestag.de/en/parliament/history/parliamentarism/third_reich/third_reich-200358'],'После назначения Гитлера рейхсканцлером 30 января 1933 г. парламентская система была разрушена. Название Веймарская республика неприменимо к 1934–1935 гг. Уточнение режима не изменяет исходные довоенные границы.');
  }
  const yugoslaviaReview=yugoslaviaChronologyReview(base,from,to);
  if(yugoslaviaReview){
   r={...r,name:yugoslaviaReview.name,nameRu:yugoslaviaReview.nameRu,nameStatus:'reviewed'};
   note(yugoslaviaReview.reason,yugoslaviaReview.sources,yugoslaviaReview.reasonRu);
  }
  const modernStatus=modernStatusAt(statusRules,from,to);
  if(modernStatus){
   r={...r,name:modernStatus.name,nameRu:modernStatus.nameRu,nameStatus:'reviewed',role:modernStatus.role,...(modernStatus.role!==base.role?{sourceRole:base.role}:{})};
   note(modernStatus.reason,modernStatus.sources,modernStatus.reasonRu);
  }
  if(reasons.length)r={...r,review:{reason:reasons.join(' '),...(reasonsRu.length?{reasonRu:reasonsRu.join(' ')}:{}),sources:[...sources]}};
  // Avoid artificial splits where none of the corrections applied.
  const last=out.at(-1);if(last&&JSON.stringify({...last,from:0,to:0})===JSON.stringify({...r,from:0,to:0}))last.to=to;else out.push(r);
 }
 return out;
}
// Component selections are pinned to original feature/part indices. No modern
// geometry, coordinate interpolation or nearest-year geometry is introduced.
export function reviewedGeometryParts(r,derived=[]){
 if(r.sourceIndex===13265)return [{index:13265,part:0},...((r.from<1964?[0]:[0,1,2]).map(part=>({index:13271,part})))];
 if(r.sourceIndex===13271&&r.from<1964)return [1,2].map(part=>({index:13271,part}));
 const exclusions=exclusionsFor(r.sourceIndex,r.from,derived);
 if(exclusions.length){
  const excluded=new Set(exclusions.flatMap(rule=>rule[3]));
  return Array.from({length:exclusions[0][1]},(_,part)=>part).filter(part=>!excluded.has(part)).map(part=>({index:r.sourceIndex,part}));
 }
 if(r.sourceIndex===13305&&r.sourceName==='Kingdom of Great Britain')return [2,3,4,5,6,7,13,14].map(part=>({index:13305,part}));
 if(r.sourceIndex===13684&&r.sourceName==='Kingdom of Great Britain')return [1,2,3,4,5,6,7,8].map(part=>({index:13684,part}));
 if(r.sourceIndex===11956&&r.sourceName==='Netherlands Antilles'&&r.from>=1976&&r.to<2010)return (r.from<1986?[1,2,3]:[1,2]).map(part=>({index:11956,part}));
 if(r.sourceIndex===13659&&r.sourceName==="People's Republic of Angola")return [{index:13659,part:0},{index:13753,part:0}];
 if(r.sourceIndex===13277&&r.sourceName==='Estado Novo'&&r.from>=1974)return [7,8,9,10,20,21].map(part=>({index:13277,part}));
 if(r.sourceIndex===13399&&r.sourceName==='Portugal'&&r.from>=2000)return [1,2,3,4,5,6].map(part=>({index:13399,part}));
 return null;
}
// Precisely identified by the bulk GEOS audit. Only retract zero-area spikes in
// interior rings: no shell, coordinate, polygon extent or historical claim changes.
const RETRACED_HOLES=new Set([
 'f997fe499f3ddf20456b2d95b3453ef88f1abb29ef6a2f1df95fdd48287661e9','50204fb705323b193bdcd69a37b4d33c32dbfdd55220b17b521e07eca0ef9d86',
 '00786671cb5daa0fa15b18636ead2753b15377443bdd09e13a530b88b9078d2f','962c7db877623c69f7517952f2ec79d401f08d950101dd747ca4b591a3305962',
 'cec2a64fe0b26774482c6ba3bd37d8a48f8606d080858534065e7806a0c01fc3','27a6bacb623875306d1f48e960e06396d390bbec077f05848588cd0632e7c72b',
 '7819e7b5ec9482a5cb0c52edc9b6987a82a3d856af63e68d5eca48a7e2889bb8','16e63e027a8082f89428731513ab3e5005f8b657a95e370b5a5766f4b8296a0b',
 'edfcab649fbe27ee26898125ca418acde76b7cf03ceb877b68444f3f76fd654f','274cd2ebff1fef2b38376a9aa953f4d3c8f3207bcdbeecf0b857196a0500d731',
 'af6ace1e0cbeacecd733df2007fea7d0a0a14395b0b37f5d64e36b140ec10fd3','cda8ecb9fd71fa7512fcd9972418a12000ac7dc5566ca800d9a6c4730c5ec2c0',
 '69fde5edb1cf8f8e0a239b131801f552e12eed146fb68aa74a8602504c919bba'
]);
const samePoint=(a,b)=>a[0]===b[0]&&a[1]===b[1];
export function removeRetracedHole(ring){
 const pts=ring.slice(0,-1);let changed=true;
 while(changed&&pts.length>2){
  changed=false;for(let i=0;i<pts.length;i++){
   const next=(i+1)%pts.length,after=(i+2)%pts.length;
   if(samePoint(pts[i],pts[next])){pts.splice(next,1);changed=true;break}
   if(samePoint(pts[i],pts[after])){for(const k of [next,after].sort((a,b)=>b-a))pts.splice(k,1);changed=true;break}
  }
 }
 if(pts.length<3)return null;
 return [...pts,pts[0]];
}
function repairGeometry(geometry,sourceGeometryId){
 if(!RETRACED_HOLES.has(sourceGeometryId))return geometry;
 const fix=p=>[p[0],...p.slice(1).map(removeRetracedHole).filter(Boolean)];
 return {...geometry,coordinates:geometry.type==='Polygon'?fix(geometry.coordinates):geometry.coordinates.map(fix)};
}

function validateGeometry(g) {
  assert.ok(g && ['Polygon','MultiPolygon'].includes(g.type));
  const polygons = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  assert.ok(Array.isArray(polygons) && polygons.length);
  for (const polygon of polygons) {
    assert.ok(Array.isArray(polygon) && polygon.length);
    for (const ring of polygon) {
      assert.ok(Array.isArray(ring) && ring.length >= 4);
      for (const point of ring) assert.ok(Array.isArray(point) && point.length >= 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]) && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 90);
      assert.deepEqual(ring[0], ring.at(-1), 'unclosed ring');
    }
  }
}

// Rare near-coincident edges in the generalized source can break the sweep
// algorithm. Retry on a documented sub-meter grid only for that partition.
export function partitionHistoricalGeometry(base,cuts){
  try{return polygonClipping.difference(base,...cuts);}
  catch(e){
    const snap=ps=>ps.map(p=>p.map(r=>r.map(([x,y])=>[Math.round(x*1e6)/1e6,Math.round(y*1e6)/1e6])));
    return polygonClipping.difference(snap(base),...cuts.map(snap));
  }
}

// Second pass over the remaining exact-component registry. Each row asserts
// contemporaneous, identical source coastlines before excluding a duplicate.
const colonialEvidence='https://github.com/Seshat-Global-History-Databank/cliopatria/tree/5f433377139a6eeaeacbdc894b70f8805b72c8b5';
const comoroTreaties='https://mjp.univ-perp.fr/constit/km1886.htm';
const comoroHistory='https://documents1.worldbank.org/curated/en/831811468771713041/pdf/multi0page.pdf';
const comoroTraditionalRegions='https://files.core.ac.uk/download/46813576.pdf';
const colonialNote='Одинаковая исходная геометрия колониального владения показана один раз; отдельная запись не означает независимость от метрополии.';
export const secondaryExactReviews=[
 [13590,13526,2014,2023,[0],[0],'Крым: международно признанная принадлежность Украине; с 2014 года фактический контроль России. Карта правового статуса не отображает отдельную линию военного контроля.','https://digitallibrary.un.org/record/767883'],
 [13277,13325,1973,1973,[18],[0],'Гвинея-Бисау провозгласила независимость в 1973 году; признание Португалией последовало в сентябре 1974 года. Контур не реконструирует фронт войны.','https://digitallibrary.un.org/record/447673/files/A_10207_S_11811-EN.pdf'],
 [13262,13299,1967,1968,[27],[0],'Антигуа получила статус ассоциированного с Великобританией государства в 1967 году; независимость Антигуа и Барбуды — 1981 год.','https://www.legislation.gov.uk/ukpga/1967/4'],
 [13232,13271,1963,1963,[8,9],[1,2],'Занзибар получил независимость 10 декабря 1963 года; объединение с Танганьикой произошло в 1964 году.',TANZANIA_UN],
 [13019,13142,1953,1953,[49],[2],'Острова Амами возвращены под управление Японии в декабре 1953 года.',RYUKYU],
 [13019,13062,1948,1948,[29,33],[0,1],'Республика Корея образована в августе 1948 года; признана США 1 января 1949 года.','https://history.state.gov/countries/korea-south'],
 [11633,11746,1864,1864,[9,13,11,10],[0,4,3,1],'Ионические острова переданы Греции в 1864 году.','https://api.parliament.uk/historic-hansard/commons/1902/dec/11/british-cemeteries-in-the-ionian-states'],
 [12130,12174,1898,1899,[0],[0],'Критское государство с 1898 года — автономия под османским сюзеренитетом, не полная независимость.','https://www.crete.gov.gr/chronologio-periodoy/'],
 [10408,10552,1800,1802,[2,19,14,15,10,8,26,24,1,5,9,23,16,17,25,7,22,6,12,20,21,11,4,3,18],[2,18,13,14,10,8,25,23,1,5,9,22,15,16,24,7,21,6,12,19,20,11,4,3,17],colonialNote,colonialEvidence],
 [7641,7690,1502,1506,[18,10,3,4,2,5,12,1,11,0,15,13,14],[16,9,5,6,3,7,11,2,10,1,4,12,13],colonialNote,colonialEvidence],
 [8229,8258,1564,1571,[5,15,2,12,18,3,8,4,10,7,6,14,13,17,9,11,16],[4,14,1,11,16,2,7,3,9,6,5,13,12,15,8,10,0],colonialNote,colonialEvidence],
 ...[[10326,1791,1791],[10351,1792,1793]].map(([target,from,to])=>[9759,target,from,to,[1,7,10,6,0,8,9],[11,14,17,13,10,15,16],colonialNote,colonialEvidence]),
 ...[[10386,1794,1795,7,6],[10427,1796,1796,7,6],[10477,1797,1798,11,10],[10487,1799,1799,14,13],[10557,1800,1802,1,0],[10566,1803,1804,1,0],[10656,1805,1805,7,6],[10668,1806,1806,7,6],[10719,1807,1808,6,5],[10778,1809,1810,10,9]].map(([target,from,to,a,b])=>[9759,target,from,to,[1,0],[a,b],colonialNote,colonialEvidence]),
 [11329,11399,1843,1845,[1],[8],'Франция вступила во владение Майоттой 13 июня 1843 года; остров включён в колонию Нуси-Бе и зависимые территории.',comoroTreaties],
];
export const earlyComorosRoutes=[[9189,4,1677,1720],[9631,2,1721,1726],[9660,2,1727,1740],[9759,2,1741,1814],[11008,0,1815,1819],[11071,1,1820,1839],[11329,1,1840,1841]];
// Review the remaining exact overlaps as a fixed queue. A dependency or
// occupation is a historical relationship, not a second independent polygon.
const manxSource='https://manxnationalheritage.im/wp-content/uploads/2020/01/Vikings-in-Mann-Teachers-Guide.pdf';
const manxNote='Мэн и острова — отдельное морское королевство в орбите Норвегии. Связь с норвежской короной не означает постоянное прямое управление из Норвегии; Магнус Босоногий временно подчинил королевство.';
const rusSource='https://www.encyclopediaofukraine.com/display.asp?linkpath=pages%5CK%5CY%5CKyivanRushDA.htm';
const rusNote='В составе и при распаде древнерусского государства существовали отдельные княжества. Общая династическая связь не означает двойной суверенитет; совпавшая ячейка исходной сетки принадлежит локальной записи, её точная внешняя граница не подтверждена.';
const genoaSource='https://www.treccani.it/enciclopedia/genova_%28Enciclopedia-machiavelliana%29/';
const genoaNote='Местная генуэзская запись сохраняется: господство французских и миланских правителей было переменным. Дубликат не изображается как ещё одно географическое владение; точные линии смены контроля не восстановлены.';
const pacificSource='https://www.awm.gov.au/learn/schools/sww/pacific';
const pacificNote='Политическая принадлежность показана отдельно от японской военной оккупации в 1942–1945 годах. Источник подтверждает театр военных действий, но не одновременный контроль каждого острова на протяжении всего года.';
const philippineSource='https://ncca.gov.ph/about-ncca-3/subcommissions/subcommission-on-cultural-heritagesch/historical-research/politico-diplomatic-history-of-the-philippines/';
const philippineNote='Местное политическое образование и династические/торговые связи с Брунеем показаны раздельно. Влияние Брунея не означает прямого управления всеми его союзниками; исходный контур не является точной исторической съёмкой.';
const dutchNote='Британское управление Нидерландской Ост-Индией в переходный период после захвата Явы в 1811 году не образует вторую независимую политическую территорию. Сохранён контур конкретной колонии, не предполагающий одинакового фактического контроля над всеми островами.';
const dutchSource='https://emuseum.aberdeencity.gov.uk/objects/85179/mountbatten-medallic-history-of-great-britain-and-the-sea-medal';
const rusRoutes=[[5405,1216,1219,1],[5357,1210,1215,1],[5333,1206,1209,1],[5219,1202,1205,1],[5182,1192,1201,1],[4448,1056,1191,1],[4692,1094,1125,5],[4605,1072,1093,5],[4511,1056,1084,3],[4466,1056,1071,5]];
const genoaRoutes=[[7933,1521,1525,2],[7893,1519,1520,2],[7829,1516,1518,2],[7808,1512,1515,2],[7755,1507,1511,3],[7701,1502,1506,4],[7643,1497,1501,2],[7622,1492,1496,1],[7388,1463,1481,1]];
export const thirdExactReviews=[
 [12956,12888,1945,1945,[122,113,105,120,104,121,111,114,124],[45,77,66,80,64,81,75,78,47],pacificNote,pacificSource],
 [12923,12888,1944,1944,[129,135,31,126,118,133,117,134,32,131,33,124,127,138,136],[79,45,50,77,66,80,64,81,51,43,52,75,78,47,46],pacificNote,pacificSource],
 [12904,12888,1943,1943,[147,154,149,111,26,145,137,152,136,153,142,27,150,151,139,28,143,146,141,148,156,155,144],[79,45,41,44,50,77,66,80,64,81,74,51,42,43,69,52,75,78,72,40,47,46,76],pacificNote,pacificSource],
 [12956,12910,1945,1945,[28],[2],'Японская оккупация Индокитая в 1945 году не была передачей суверенитета Японии; в течение года менялся политический статус и фактическое управление.','https://history.state.gov/historicaldocuments/frus1945v06/d170'],
 [12852,12765,1940,1940,[35,34,69,70],[2,1,8,9],'Норвегия оккупирована Германией с апреля 1940 года; законное правительство продолжало деятельность в изгнании. Это не аннексия территории Германии.','https://www.regjeringen.no/en/the-government/previous-governments/regjeringer-siden-1814/historiske-regjeringer/norways-governments-1940-1945/johan-nygaardsvolds-government/id438691/'],
 [12295,12345,1913,1913,[72,73],[8,9],colonialNote,colonialEvidence],
 [10869,10882,1814,1814,[1,0,3],[2,0,3],'Восточноафриканские владения оманского султана представлены отдельной региональной записью; это не независимая от Омана территория.','https://whc.unesco.org/uploads/nominations/1055.pdf'],
 [10855,10767,1812,1813,[67,75,69,70,84,80,87,83,34,82,71,73,85,36,78,79,88,76,66,77,86,72,68,74],[2,22,16,17,29,7,31,28,1,27,18,20,30,6,25,5,10,23,0,24,9,19,3,21],dutchNote,dutchSource],
 [10840,10767,1811,1811,[65,73,67,68,81,77,84,80,33,79,69,71,82,35,76,34,85,74,64,75,83,70,66,72],[2,22,16,17,29,7,31,28,1,27,18,20,30,6,25,5,10,23,0,24,9,19,3,21],dutchNote,dutchSource],
 [10780,10978,1816,1816,[2],[9],'Остров Банка перешёл к британцам по договору 1812 года, затем к нидерландцам в ходе возврата колоний в 1816 году.','https://searcharchives.bl.uk/catalog/040-003377793'],
 [10780,10855,1812,1812,[1,2],[37,39],'Банка и Белитунг уступлены британцам по соглашению от 17 мая 1812 года.','https://geologi.esdm.go.id/storage/publikasi/UpSPbHG8i7VYakTV7JEn4Obk70FowYWUM1YQ9.pdf'],
 [7792,8003,1529,1581,[5,3],[2,0],philippineNote,philippineSource],
 [7792,7947,1526,1571,[9],[0],philippineNote,philippineSource],
 [7792,7906,1521,1525,[9],[0],philippineNote,philippineSource],
 ...genoaRoutes.map(([source,from,to,part])=>[source,7268,from,to,[part],[5],genoaNote,genoaSource]),
 [7338,7268,1459,1462,[2,3],[5,6],genoaNote,genoaSource],
 [7268,7462,1475,1475,[12,13],[7,8],'В 1475 году османское завоевание прекратило генуэзское управление соответствующими черноморскими колониями.',genoaSource],
 [6608,6741,1395,1401,[2],[2],'После воссоединения владений Джучидов Токтамышем отдельная запись Синей Орды не означает вторую суверенную территорию. После поражения 1395 года фактический контроль был изменчив.','https://www.cambridge.org/core/services/aop-cambridge-core/content/view/AEB03260F727D9147A9043682A24804B/S1356186324000269a.pdf/between_the_chinggisid_principle_loyalty_and_selfaggrandisement_jochid_elites_in_the_time_of_troubles_1359_to_circa_1380.pdf'],
 [6608,6711,1385,1394,[2],[2],'Токтамыш объединил владения Джучидов; дублирующее обозначение Синей Орды не означает второе государство на этой территории.','https://eurasian-research.org/wp-content/uploads/2020/10/Saryarka-and-the-Golden-Horde.pdf'],
 [6392,6133,1346,1346,[12],[0],'Хиос перешёл под генуэзское управление в 1346 году.','https://www.chios.gr/en/afieromata/mesaioniki-chios'],
 ...rusRoutes.map(([target,from,to,part])=>[4369,target,from,to,[part],[1],rusNote,rusSource]),
 [4529,5062,1177,1187,[6,8,0],[1,2,0],manxNote,manxSource],
 [4529,5024,1169,1176,[6,8,0],[1,2,0],manxNote,manxSource],
 [4529,4703,1094,1168,[6,5,2,7,4,8,1,3,0],[7,6,3,8,5,9,2,4,1],manxNote,manxSource],
 [4529,4658,1085,1093,[6,5,2,7,4,8,1,3,0],[6,5,2,7,4,8,1,3,0],manxNote,manxSource],
 [4586,4694,1094,1098,[2],[0],'Мальта после похода Рожера I в 1091 году признавала норманнский сюзеренитет; местное мусульманское население и администрация сохранялись.','https://malteselivingabroad.gov.mt/wp-content/uploads/2023/03/NEWS275.pdf'],
 [4863,4640,1139,1146,[1],[0],'В XII веке на Корсике преобладало пизанское влияние; имперские притязания не создают отдельного контура над тем же островом.','https://italica.cultura.gov.it/percorsi/p/g9ucoyi26da7852pr05n26tm'],
 [4539,4640,1085,1093,[1],[0],'Пизанское влияние на Корсике представлено отдельно от имперской принадлежности; это не два независимых острова.','https://italica.cultura.gov.it/percorsi/p/g9ucoyi26da7852pr05n26tm'],
 [3376,3404,884,885,[18],[0],'Кипр в период византийско-арабского соперничества имел особый режим; местная запись кондоминиума не означает независимое государство или точную линию раздела.','https://www.culture.gov.cy/dmculture/DA/DA.nsf/DMLchtable_en/DMLchtable_en?OpenDocument=&print='],
 [6591,6715,1385,1394,[1],[0],'Дубровницкая республика после 1358 года самостоятельно управлялась под покровительством венгерской короны; дублирующая её контур сербская запись не подтверждает сербский суверенитет.','https://hrcak.srce.hr/en/file/98050'],
 [6041,5885,1298,1304,[2,3],[0,1],'Мальорка в этот период сохраняла отдельное королевство; принадлежность к арагонской династической сфере не превращает её в два независимых государства.','https://www.caib.es/pidip2front/ficha_convocatoria.xhtml?lang=es&urlSemantica=8818060'],
 [4310,4203,1034,1035,[6,5,9,8],[17,16,15,14],'Кнут владел норвежской короной; в 1035 году Норвегия перешла к Магнусу. Сохраняется местное королевство, а не дублирующий контур объединения корон.','https://www.english-heritage.org.uk/learn/histories/1066-and-the-norman-conquest/northern-battles-1066/'],
 [4257,4203,1028,1033,[6,5,9,8],[17,16,15,14],'Владение Кнутом норвежской короной было частью объединения корон Англии, Дании и Норвегии; сохраняется отдельная запись Норвегии.','https://www.english-heritage.org.uk/learn/histories/1066-and-the-norman-conquest/northern-battles-1066/'],
 [3926,3869,962,969,[0,1],[0,2],'В 962 году Оттон I объединил итальянскую корону с императорской; местное Итальянское королевство не является вторым независимым сувереном.','https://www.treccani.it/enciclopedia/il-regno-italico_%28Storia-della-civilta-Europea%29/'],
 [3901,3869,961,961,[0,1],[0,2],'В 961 году Оттон I вернулся в Италию и получил итальянскую корону; личная уния корон не делает одинаковые контуры двумя территориями.','https://www.treccani.it/enciclopedia/la-dinastia-sassone-e-il-sacro-romano-impero_%28Storia-della-civilt%C3%A0-europea-a-cura-di-Umberto-Eco%29/'],
 [10342,10328,1792,1793,[0,3,1,2],[0,4,1,2],'Нгуен Ань занял Сайгон в 1788 году, сделал Зядинь своей столицей и опорой для борьбы с Тэйшонами. Это не утверждение о точной линии фронта.','https://baotanglichsu.vn/VI/Articles/3091/7512/ngam-cac-thanh-co-viet-nam-tu-tren-cao-phan-1.html'],
 [9564,9740,1738,1740,[5],[0],'Бахрейн был занят войсками Надир-шаха в 1736 году; отдельный оманский контур на том же острове не соответствует этому переходу.','https://www.iranicaonline.org/articles/navy-i-nader-shah/'],
 [7853,7200,1519,1519,[6],[1],'Экспедиция Кортеса высадилась на Косумеле в 1519 году; местный правитель Нахум Пат оставался у власти и встретил экспедицию Монтехо в 1527 году. Высадка не равнозначна постоянной аннексии.','https://mexicograndezaydiversidad.inah.gob.mx/images/fasciculos/MexicoGrandezaDiversidad_F-08.pdf'],
 [1048,943,-48,-47,[16],[1],'В 48–47 гг. до н. э. Кипр в ходе Александрийской войны был возвращён Египту; дата перехода в течение этого периода не установлена с точностью до дня.','https://publications.gov.cy/assets/user/publications/CyprusAlwaysEurope/Cyprus_has_always_been_Europe_ENEL.pdf'],
 ];
// Last exact-overlap pass: retain the more specific political record when
// evidence supports it. These decisions do not certify the imported borders.
export const fourthExactReviews=[
 [10852,10794,1812,1813,[12],[1],'Рюген оставался частью Шведской Померании до передачи Пруссии в 1815 году. Французское военное присутствие в 1812–1813 гг. не означало аннексии.','https://www.greifswald.de/de/urlaub-kultur/stadtgeschichte-persoenlichkeiten/stadtgeschichte/schwedenzeit/index.html'],
 [7335,6859,1459,1474,[1,2],[5,6],'Региональная историография Банки и Белитунга относит эти острова к периоду Шривиджаи и Маджапахита до 1475 г.; султанатская эпоха выделяется отдельно. Точные пределы власти не подтверждены.','https://disparbudkepora.babelprov.go.id/sites/default/files/dokumen/bank_data/Historiografi%20Bangka%20Belitung%20%281%29.pdf'],
 [6859,7336,1459,1474,[13],[0],'После падения раннего Сингапура его правитель основал Малаккский султанат; Сингапур стал частью этого султаната. Прежнее яванское влияние не означает продолжающейся прямой власти Маджапахита.','https://www.roots.gov.sg/stories-landing/stories/a-game-of-thrones/a-game-of-thrones'],
 [7187,7268,1453,1453,[1],[1],'Дорино I Гаттилузио ещё до 1453 года получил Лемнос как феод; после падения Константинополя власть династии подтверждена султаном за дань. Генуэзская династическая запись не означает прямого управления республикой из Генуи.','https://isamveri.org/pdfdkm/12/DKM120184.pdf'],
 [6167,6346,1344,1346,[0],[0],'Эдуард III пожаловал остров Мэн Уильяму Монтегю в 1333 году; его сын наследовал владение в 1344 году. Шотландские притязания сохранялись, но не равнозначны второму прямому владению.','https://radar.brookes.ac.uk/radar/file/b86ba867-c96b-c287-3466-2d5a5c1b92f2/1/edge1997manx.pdf'],
 [6233,6167,1326,1328,[5],[0],'Мэн после возвращения под власть шотландских правителей в 1310-е гг. оставался предметом англо-шотландских притязаний. В 1328 году английская сторона обязалась не содействовать лишению шотландцев острова; точная дата смены контроля не установлена.','https://www.isle-of-man.com/manxnotebook/fulltext/hist1900/ch17.htm'],
 [5983,5356,1296,1304,[2],[1],'Сирос вошёл в герцогство Архипелага в 1207 году; данные о византийском возврате отдельных Киклад не подтверждают одновременную прямую власть Византии над Сиросом.','https://www.ime.gr/chronos/projects/fragokratia/en/webpages/aegean_gen.html'],
 [5909,5356,1279,1280,[1],[1],'Сирос был завоёван венецианцами в 1207 году; греческая служба древностей относит последующие века к периоду латинского управления.','https://cyclades.culture.gov.gr/en/location/byzantine-syros/'],
 [5457,5198,1220,1226,[5],[0],'Бонифачо с конца XII века являлся генуэзским укреплённым поселением; французская запись того же участка не подтверждается. Размер исходного округа остаётся приблизительным.','https://bonifacio.co.uk/discover/bonifacio-town-of-art-and-history/bonifacio-citadel/'],
 [2797,2858,763,767,[4],[0],'С 763 года Неаполь управлялся автономным герцогом Стефаном, сохраняя связи с византийским миром; местная юрисдикция не является второй копией имперского контура.','https://whc.unesco.org/document/154119'],
 [2238,2298,626,632,[0],[1],'Беда сообщает о подчинении Эдвином Меванских островов (Мэна и Англси). Это свидетельство верховенства, не доказательство прямого административного управления или точного года перехода.','https://orca.cardiff.ac.uk/id/eprint/161165/1/Guy%20-%20Manaw%20of%20the%20Britons.pdf'],
 [510,503,-315,-314,[4,0,8,6,3,9,1,7,5,13,12],[4,1,10,6,3,12,2,7,5,17,15],'В 315 г. до н. э. Антигон объявил свободу и автономию греческих городов; война диадохов и гарнизоны продолжались. Сохранён сводный контур греческих общин, а не вторая копия единой Македонской державы; это не подтверждение независимости каждого полиса.','https://penelope.uchicago.edu/Thayer/E/Roman/Texts/Diodorus_Siculus/19C%2A.html'],
 [510,503,-313,-308,[4,0,8,6,3,9,1,7,5,13],[4,1,10,6,3,12,2,7,5,17],'В ходе войн диадохов менялись гарнизоны и союзы греческих полисов; мир 311 г. до н. э. признавал их автономию. Сохранён сводный контур общин, не утверждение об их полной независимости или непрерывной власти одного правителя.','https://penelope.uchicago.edu/Thayer/E/Roman/Texts/Diodorus_Siculus/19F%2A.html'],
 [180,187,-700,-676,[4],[1],'Гадир и другие финикийские поселения южной Иберии образовывали колониальную сеть, связанную с Тиром. Местная колониальная запись сохранена вместо дублирующей метрополии; площадь исходного контура не является доказанной границей колонии.','https://turismo.cadiz.es/es/node/17545'],
];
// Keep the original island outline and distinguish the dated change of control
// from unsupported attribution of a neighbouring island.
export const fifthExactReviews=[
 [1083,1052,-31,-31,[9],[1],'Лемнос возвращён Афинам в 166 г. до н. э.; монеты раннего Августова периода и афинские декреты после Акция подтверждают сохранение афинских клерухий при римском верховенстве. Сохранена запись греческих общин, а не птолемеевская атрибуция.','https://www.corpus-nummorum.eu/en/typology/38'],
 [830,809,-202,-202,[11],[5],'Самос сохранялся военно-морской базой Птолемеев до захвата Филиппом V в 201 г. до н. э. Поэтому в 202 г. оставлен птолемеевский контур; соседняя Икария рассматривается независимо.','https://doi.org/10.1371/journal.pone.0193786.s002'],
 [809,830,-201,-198,[5],[11],'Филипп V захватил Самос в 201 г. до н. э.; Птолемеи вернули остров приблизительно в 197 г. до н. э. На годовой карте 201 год отмечает переход власти; захват Самоса не доказывает захват Икарии.','https://doi.org/10.1371/journal.pone.0193786.s002'],
 [692,665,-230,-226,[9],[2],'Археологический музей Самофракии относит переход острова под контроль Птолемеев ко второй половине III века до н. э. и захват Филиппом V к 200/199 гг. до н. э. Сохранена птолемеевская атрибуция острова, без утверждения об отмене местного самоуправления.','https://www.samothracemuseum.gr/en/timeline-of-samothrace/'],
 [701,665,-225,-219,[10],[2],'Самофракия находилась в птолемеевской сфере до захвата Филиппом V в 200/199 гг. до н. э.; местные декреты в честь птолемеевских должностных лиц свидетельствуют о взаимодействии с островной общиной. Это не доказательство прямого управления каждым поселением.','https://www.samothracemuseum.gr/en/timeline-of-samothrace/'],
];
export const sixthExactReviews=[
 [815,808,-203,-203,[12],[13],'Кизик сохранял собственные городские институты и выступил на стороне Родоса против Филиппа V в войне 202–201 гг. до н. э. Сохранён контур местной греческой общины в 203 г. до н. э.; его точные сухопутные границы не подтверждены.','https://repository.ukim.mk/bitstream/20.500.12188/791/1/Comfortably_Sunk_Philip_the_Battle_of_Ch.pdf'],
 [1083,1052,-31,-31,[2],[0],'Декрет IG XII.5.653 свидетельствует о собственных совете и народном собрании Сироса во II–I вв. до н. э.; городская община продолжала существовать при римском влиянии. В 31 г. до н. э. сохранён контур местной общины, а не неподтверждённая птолемеевская атрибуция. Точный провинциальный статус не установлен.','https://attalus.org/docs/other/inscr_201.html'],
];
// Hypothesis-based cartographic choices are tracked separately from established
// chronological attributions; the source is explicitly tentative.
export const provisionalExactReviews=[
 [2436,2453,644,646,[11],[2],'Эльба: вероятная лангобардская принадлежность после завоеваний Ротари в 643–644 гг. Это рабочая реконструкция, а не установленная дата аннексии острова. Археологическое исследование прямо обозначает датировку присоединения как гипотезу.','https://www.academia.edu/59443324/UN_FILO_CHE_CI_LEGA_STORIE_DI_POPULONIA_E_DELL_ISOLA_D_ELBA_TRA_L_ANTICHIT%C3%80_CLASSICA_E_L_ALTO_MEDIOEVO',['https://www.treccani.it/enciclopedia/elba/','https://www.academia.edu/35105672/Catia_Renzi_Rizzo_Pisa_Lucca_i_Longobardi_e_il_mare_secoli_VII_VIII']],
];
// Both exact claims are demonstrably conflicting, but the literature does not
// establish a unique owner of the whole footprint for each year. Preserve both
// source records as evidence, render one explicitly uncertain region instead.
const exactConflictReviews=[
 [9854,10012,1768,1768,[0],[0],'Корсика — переход 1768 года','Генуя уступила права Франции по Версальскому договору 15 мая 1768 г.; республика Паоли сопротивлялась до поражения в 1769 г. К концу августа французы заняли Кап-Корс, а в ноябре потребовали сдачи оружия у его жителей. Северная часть полуострова восстановлена отдельно; остальной остров остаётся областью неуточнённого контроля.','https://www.isula.corsica/linguacorsa/Approche-historique-geographique-et-economique-de-la-Corse_a78.html',['https://www.academia.edu/40638823/R_O_C_C_H_E_Revue_On_Line_Cap_Corse_Historique_vol_6_2019','https://www.servicehistorique.sga.defense.gouv.fr/en/node/1151057']],
 [9047,9089,1662,1664,[0],[0],'Золотой Берег — область восточнее Кейп-Коста','Исходный контур находится восточнее замка Кейп-Коста и включает район Мори. Договор Вест-Индской компании с правителем и старейшинами Асебу от 21 марта 1657 г. касается береговой полосы у форта Нассау, а не всей прилегающей территории. Здесь сохранялись местные африканские владения Асебу, Фету и Фанте; датская и шведская заливки не подтверждают суверенитет над всем контуром.','https://mass.cultureelerfgoed.nl/fort-nassau',['https://dokumen.pub/trade-and-politics-on-the-gold-coast-1600-1720-a-study-of-the-african-reaction-to-european-trade-9780198216537.html','https://books.openedition.org/ifra/pdf/3775']],
 [7908,8183,1552,1555,[1],[16],'Маскат — португальско-османское соперничество','В 1552 году Пири-реис захватил Маскат и продолжил поход к Ормузу; после его ухода португальцы вновь заняли Маскат. Архивные свидетельства описывают военно-морскую борьбу и контроль портов, но не подтверждают политическую границу всей полосы побережья.','https://www.sabrizain.org/malaya/library/portrecords.pdf'],
 [7955,8030,1534,1539,[0],[6],'Южный Пьемонт — спорные владения','Контур включает Бра и Кераско, но не Альбу и Асти. Бра вновь занят французами в 1536 г. Кераско юридически передан Беатрисе Португальской в 1531 г.; имперский гарнизон сохранялся, а в 1537 г. город пережил французское нападение и возвращение под имперский контроль. Нельзя распространить власть над одним городом на всю область.','https://www.treccani.it/enciclopedia/piemonte_%28Enciclopedia-Italiana%29/',['https://municipium-images-production.s3-eu-west-1.amazonaws.com/s3/874/allegati/archivio-storico.pdf','https://cherascocultura.it/quando-cherasco-divento-sabauda/','https://archiviodistatotorino.beniculturali.it/inventari/?id=313532','https://www.cherasco1547.org/public/pdf/20190620153420_Gli_Ebrei_di_Cherasco.pdf']],
 [7955,8016,1529,1533,[0],[4],'Южный Пьемонт — спорные владения','Контур включает Бра и Кераско, но не Альбу и Асти. В Бра после 1525 г. изменился военный контроль; в 1531 г. Кераско принёс присягу Беатрисе Португальской, супруге герцога Савойского, при сохранявшемся имперском гарнизоне. Правовой титул и военное присутствие следует различать.','https://archiviodistatotorino.beniculturali.it/inventari/?id=313532',['https://municipium-images-production.s3-eu-west-1.amazonaws.com/s3/874/allegati/archivio-storico.pdf','https://cherascocultura.it/quando-cherasco-divento-sabauda/','https://www.cherasco1547.org/public/pdf/20190620153420_Gli_Ebrei_di_Cherasco.pdf']],
 [1986,2144,577,578,[2,3],[0,1],'Южная Аравия — аксумско-сасанидский переход','В 570-е годы эфиопское правление в Йемене было оспорено местной династией и персидскими войсками; источники расходятся в датировке смены власти. Нельзя представлять весь южноаравийский контур как два одновременно установленных царства.','https://www.iranicaonline.org/articles/abna-term/'],
 [1620,1661,410,442,[2,3],[1,2],'Хорезм — кидариты и эфталиты','Два совпадающих четырёхугольника расположены в Кызылкуме к востоку от нижней Амударьи (62,30–62,46° в. д., 41,26–41,40° с. ш.), а не в районе столицы Кята. Их форма — ячейки исходной цифровой сетки, не свидетельство исторического межевания. Хорезм имел собственную династию шахов, а источники о кидаритах и эфталитах описывают прежде всего Тохаристан и соседние области. Атрибуция именно этих участков не подтверждена.','https://www.iranicaonline.org/articles/central-asia-iii/',['https://www.iranicaonline.org/articles/kidarites/','https://unora.unior.it/retrieve/afc3b506-f504-457d-ae93-bc970eb031ae/Michele%20Minardi%20The%20Oxus%20Route%20ACSS%2024_1-2-compressed.pdf','https://www.history-museum.uz/site/exposition/30']],
 [809,830,-202,-198,[4],[10],'Икария — война Филиппа V','Икария была связана с птолемеевской системой восточной Эгеиды в III веке до н. э.; даты перехода под власть Самоса остаются спорными. Захват Самоса в 201 г. до н. э. не доказывает захвата Икарии.','https://www.tandfonline.com/doi/full/10.1080/09518967.2024.2319521'],
];
export const exactConflictGroupPrefix='Неуточнённая принадлежность: ';
export const exactSchoolRegionTitles=['Корсика — переход 1768 года','Золотой Берег — область восточнее Кейп-Коста','Маскат — португальско-османское соперничество','Южный Пьемонт — спорные владения','Южная Аравия — аксумско-сасанидский переход','Хорезм — кидариты и эфталиты','Икария — война Филиппа V'];
export const exactConflictSchoolReviews=exactConflictReviews.filter(r=>exactSchoolRegionTitles.includes(r[6]));
export const exactConflictPendingReviews=exactConflictReviews.filter(r=>!exactSchoolRegionTitles.includes(r[6]));
export const earlyComorosHashes=['5e8c3940ad185cbe4cf1af0d7f420aeaaa9bead9e850dd11ecbb7a72f850de2a','ca0861672c2aec6d4ea750a6f663d4b43e5be11e371c321ed69e8c520313b233','8f31d16f944b3cefe048b3146bf73aea4320e11e4b0dcabb74b7fe8d1886569c','cf8a539df8f350003fa8d49a17d63e1c36f9ff5f3a21c912e39b611680012904'];
// Elba: approximate manual transcription of the three jurisdictions in the
// regional historical atlas, section 8.19, printed p.114; the map is not a
// georeferenced cadastral survey. Bagnaia and the Felciaio boundary are anchors.
// Only the coastline is modern (Natural Earth); no modern municipal borders.
export const elba1797Partition={
 source:9986,part:2,from:1797,to:1798,
 sources:['https://www.consiglio.regione.toscana.it/upload/eda/pubblicazioni/vol2.pdf','https://www.rmg.co.uk/collections/objects/rmgc-object-540400','https://www.comune.rio.li.it/vivere-il-comune/luoghi/localita-bagnaia/','https://www.consiglio.regione.toscana.it/upload/eda/pubblicazioni/pub4072.pdf',independentIslands.source.url],
 outline:[[[10.44337,42.845445],[10.436046,42.838121],[10.431163,42.827867],[10.430675,42.816148],[10.436697,42.804429],[10.430024,42.787584],[10.420258,42.776435],[10.406912,42.768988],[10.388845,42.763495],[10.40797,42.75727],[10.425141,42.74079],[10.430675,42.722113],[10.415538,42.708889],[10.410981,42.717963],[10.403331,42.718899],[10.39324,42.718207],[10.381358,42.722561],[10.377289,42.727973],[10.367198,42.745998],[10.364268,42.749823],[10.351248,42.755683],[10.337901,42.764838],[10.325043,42.764838],[10.313731,42.742987],[10.304535,42.759752],[10.265391,42.744574],[10.245372,42.75727],[10.240001,42.741889],[10.235199,42.735907],[10.229666,42.735419],[10.147227,42.737291],[10.124848,42.743109],[10.106781,42.757392],[10.10141,42.784003],[10.111664,42.801256],[10.132986,42.811916],[10.158214,42.817288],[10.179535,42.818752],[10.189952,42.816881],[10.212169,42.807847],[10.224376,42.804429],[10.242198,42.803168],[10.26588,42.804429],[10.264903,42.809394],[10.264334,42.810452],[10.262706,42.810248],[10.259044,42.811916],[10.272146,42.818752],[10.272146,42.826239],[10.272146,42.827338],[10.289317,42.825629],[10.326834,42.826239],[10.322113,42.811713],[10.332774,42.805976],[10.347341,42.805854],[10.354666,42.808173],[10.358084,42.817532],[10.365977,42.822943],[10.374766,42.827094],[10.381358,42.832424],[10.3921,42.857978],[10.399913,42.868842],[10.412364,42.873358],[10.422048,42.870836],[10.431,42.864447],[10.438487,42.855455],[10.44337,42.845445]]],
 // Digitized generalized separation from the published diagram: Tuscany
 // encloses Portoferraio, the Presidi enclose Porto Longone and Fort Focardo.
 masks:[[[[10.26,42.86],[10.26,42.819],[10.267,42.8],[10.292,42.79],[10.31,42.788],[10.316,42.774],[10.334,42.766],[10.345,42.75],[10.355,42.757],[10.356,42.775],[10.35,42.79],[10.364,42.81],[10.365,42.86],[10.26,42.86]]],
 [[[10.365,42.78],[10.376,42.791],[10.40,42.792],[10.415,42.782],[10.46,42.78],[10.46,42.736],[10.410,42.736],[10.398,42.749],[10.378,42.758],[10.365,42.77],[10.365,42.78]]]],
 areas:[['elba-tuscany-1797','Portoferraio (Grand Duchy of Tuscany)','Портоферрайо (Великое герцогство Тосканское)'],['elba-naples-1797','Porto Longone (Kingdom of Naples)','Порто-Лонгоне (Неаполитанское королевство)'],['elba-piombino-1797','Elba (Principality of Piombino)','Эльба (Княжество Пьомбино)']]
};
export function buildElbaPartition(){
 const {outline,masks}=elba1797Partition;
 const areas=masks.map(mask=>polygonClipping.intersection(outline,mask));
 assert.equal(polygonClipping.intersection(...areas).length,0);
 areas.push(polygonClipping.difference(outline,...masks));
 assert.ok(areas.every(a=>a.length));
 return areas.map(coordinates=>({type:'MultiPolygon',coordinates}));
}

// A confirmed interior fragment is not a reconstructed political frontier.
// The cut is deliberately north of the southern boundary of the Cap Corse
// jurisdiction on the 1770 map (Dal Passo, fig. 2). The years of the siege
// and local realignment (1761–64) remain unassigned (Macinaggio held out
// until March 1765), as does the rest of Corsica.
export const corsicaCore={
 id:'cap-corse',
 part:0,hash:'c6112dfe98f227b48dbd7df302405c9bd2abbe65204887ced3463de80aa1ac44',
 mask:[[[8.9,42.83],[9.6,42.83],[9.6,43.1],[8.9,43.1],[8.9,42.83]]],
 sources:[
 'https://www.stmoderna.it/uploads/pubblicazioni/870/2.LACORSICAXVIIISECOLO-FabrizioDalPasso.pdf',
 'https://www.persee.fr/doc/ahrf_0003-4436_1974_num_218_1_4183',
 'https://www.academia.edu/40638823/R_O_C_C_H_E_Revue_On_Line_Cap_Corse_Historique_vol_6_2019',
 'https://bureaudumercure.org/mercure/sites/default/files/webform/digital_copy/1044809/1764%2C%2001%2C%20vol.%201.pdf',
 ],
 periods:[
 {source:9854,from:1757,to:1760,entity:'cap-corse-genoa',name:'Cap Corse (Genoese control, documented core)',nameRu:'Кап-Корс — генуэзское управление (подтверждённая область)'},
 {source:10012,from:1765,to:1767,entity:'cap-corse-paoli',name:'Cap Corse (Corsican Republic, documented core)',nameRu:'Кап-Корс — Корсиканская республика (подтверждённая область)'},
 {source:10012,from:1768,to:1768,entity:'cap-corse-france',name:'Cap Corse (French control, documented core)',nameRu:'Кап-Корс — французское управление (подтверждённая область)'},
 ]
};
// The very small summit core is inside the old fortified town: the surviving
// Church of Our Lady of the Mount anchors it, and the Portuguese gate lies
// outside this conservative cut. The 2009 study's fig. 5 depicts a wider
// late-Dutch enclosure, NOT the 1641 frontier. Schouten's 1641 report
// independently documents the capture and the fort's hilltop interior.
export const malaccaCore={
 id:'malacca-fort',
 hash:'863c6273c2e50d9d3fdb251fb1ac5c8af5def763839bc464af335a1af8dc4323',
 mask:[[[102.24915,2.19225],[102.25005,2.19225],[102.25005,2.193],[102.24915,2.193],[102.24915,2.19225]]],
 sources:[
 'https://repo.uum.edu.my/id/eprint/13538/1/PID226.pdf',
 'https://www.dbnl.org/tekst/_ber002185901_01/_ber002185901_01_0004.php',
 'https://hpip.org/en/heritage/details/1533',
 'https://commons.wikimedia.org/wiki/Commons:Wiki_Loves_Monuments_in_Malaysia/Monuments',
 ],
 periods:[
 {source:8866,part:11,from:1641,to:1644,entity:'malacca-voc-core',name:'Malacca (VOC fortified town, documented core)',nameRu:'Малакка — крепость VOC (подтверждённая область)'},
 {source:8910,part:10,from:1645,to:1647,entity:'malacca-voc-core',name:'Malacca (VOC fortified town, documented core)',nameRu:'Малакка — крепость VOC (подтверждённая область)'},
 ],
};
// Early VOC Ceylon: these tiny clips restore only the documentary
// interiors of captured forts while the mixed Portuguese/VOC/Kandyan
// west-coast cell remains unresolved. They are NOT the perimeter of a
// colonial province, a cadastral fort survey, or a transferable modern border.
// The old Portuguese town footprints survive inside the later urban layouts;
// historic conquest dates come from the Rijksmuseum and archaeological studies.
export const ceylonFortCores=[
 {
  id:'ceylon-batticaloa-fort',
  mask:[[[81.70215,7.71175],[81.70255,7.71175],[81.70255,7.71205],[81.70215,7.71205],[81.70215,7.71175]]],
  sources:[
   'https://www.airport.lk/Bati/things_to_do/batticaloa_dutch_fort.html',
   'https://bulletin.rijksmuseum.nl/article/download/9736/10237/16002',
   'https://lakdiva.org.lk/codrington/chap08.html',
   'https://www.geonames.org/search.html?q=Batticaloa%20Fort'
  ],
  review:{
   reason:'The VOC and Kandyan allies captured the Portuguese Batticaloa fort in May 1638. This is a tiny core at the known fortress site, not the exact Portuguese 1628 plan, the later Dutch bastions, or a surveyed coastal boundary. Transfer to Kandyan control occurred afterwards; sources give different dates, so the core stops in 1641 and the rest of the territory remains unresolved.',
   reasonRu:'VOC и союзники из Канди захватили португальский форт Баттикалоа в мае 1638 г. Показан лишь небольшой внутренний фрагмент места крепости, а не точный план португальской постройки 1628 г., позднейшие голландские бастионы или береговая граница. Даты передачи Канди в источниках расходятся; участок ограничен 1641 годом, остальная территория неуточнённая.'
  },
  periods:[
   {source:8785,part:56,from:1638,to:1639,entity:'voc-batticaloa-core',name:'Batticaloa (VOC captured fortress, documented interior)',nameRu:'Баттикалоа — укрепление VOC (подтверждённый внутренний участок)'},
   {source:8866,part:12,from:1640,to:1641,entity:'voc-batticaloa-core',name:'Batticaloa (VOC captured fortress, documented interior)',nameRu:'Баттикалоа — укрепление VOC (подтверждённый внутренний участок)'}
  ],
 },
 {
  id:'ceylon-trincomalee-fort',
  mask:[[[81.24190,8.57675],[81.24230,8.57675],[81.24230,8.57705],[81.24190,8.57705],[81.24190,8.57675]]],
  sources:[
   'https://ccf.gov.lk/heritage-sites/trincomalee-fort/',
   'https://hpip.org/en/Heritage/Details/1925',
   'https://bulletin.rijksmuseum.nl/article/download/9736/10237/16002',
   'https://www.geonames.org/advanced-search.html?q=Fort%20Frederick'
  ],
  review:{
   reason:'The Dutch captured the Portuguese Trincomalee fortress in May 1639 before handing the site to Kandy. Only a tiny conservative inner fortress fragment is attributed to the VOC for 1639. The original coastal polygon and Kandy-VOC frontier are not reconstructed.',
   reasonRu:'Нидерландцы захватили португальскую крепость Тринкомали в мае 1639 г., а позднее передали её Канди. Лишь небольшой внутренний участок крепости относится к VOC за 1639 год. Исходный прибрежный контур и граница VOC с Канди остаются неуточнёнными.'
  },
  periods:[
   {source:8785,part:58,from:1639,to:1639,entity:'voc-trincomalee-core',name:'Trincomalee (VOC captured fortress, documented interior)',nameRu:'Тринкомали — крепость VOC (подтверждённый внутренний участок)'}
  ],
 },
 {
  id:'ceylon-galle-fort',
  mask:[[[80.21615,6.02785],[80.21655,6.02785],[80.21655,6.02815],[80.21615,6.02815],[80.21615,6.02785]]],
  sources:[
   'https://whc.unesco.org/en/list/451/',
   'https://whc.unesco.org/document/180038',
   'https://mass.cultureelerfgoed.nl/documents/00000041.pdf',
   'https://bulletin.rijksmuseum.nl/article/download/9736/10237/16002'
  ],
  review:{
   reason:'Galle fell to the VOC in March 1640. An extremely small interior sample of the documented Portuguese/Dutch fortified town is clipped to the dated source region. Its four straight edges are NOT historic fortification or political borders; surrounding Portuguese/VOC territory remains unresolved.',
   reasonRu:'Галле захвачен VOC в марте 1640 г. Восстановлен очень небольшой внутренний участок подтверждённого португальско-нидерландского укреплённого города внутри исходного контура. Прямые края фрагмента НЕ исторические крепостные или государственные границы; принадлежность остального побережья остаётся неуточнённой.'
  },
  periods:[
   {source:8866,part:0,from:1640,to:1647,entity:'voc-galle-core',name:'Galle Fort (VOC, documented interior only)',nameRu:'Галле — крепость VOC (подтверждённый внутренний участок)'},
   {source:8953,part:11,from:1648,to:1652,entity:'voc-galle-core',name:'Galle Fort (VOC, documented interior only)',nameRu:'Галле — крепость VOC (подтверждённый внутренний участок)'},
   {source:9013,part:11,from:1653,to:1658,entity:'voc-galle-core',name:'Galle Fort (VOC, documented interior only)',nameRu:'Галле — крепость VOC (подтверждённый внутренний участок)'}
  ],
 },
 {
  id:'ceylon-colombo-fort',
  mask:[[[79.84970,6.93270],[79.85010,6.93270],[79.85010,6.93310],[79.84970,6.93310],[79.84970,6.93270]]],
  sources:[
   'https://hpip.org/en/Contents/Place/501',
   'https://bulletin.rijksmuseum.nl/article/download/9736/10237/16002',
   'https://www.uda.gov.lk/attachments/outdated_dev_plans/Commercial%20City%20Development%20Plan/Volume%20I/English-Reduce.pdf'
  ],
  review:{
   reason:'Colombo surrendered to the VOC on 12 May 1656. This is a deliberately tiny inland excerpt of the historic Fort District, not the Portuguese fortress perimeter or the post-1656 Dutch redesign. The 1656–58 west-coast control frontier remains unknown.',
   reasonRu:'Коломбо капитулировал перед VOC 12 мая 1656 г. Показан очень небольшой внутренний фрагмент района исторического форта, а НЕ периметр португальской крепости или позднейшей голландской перестройки. Граница контроля побережья 1656–1658 гг. остаётся неизвестной.'
  },
  periods:[
   {source:9013,part:11,from:1656,to:1658,entity:'voc-colombo-core',name:'Colombo Fort (VOC, documented interior only)',nameRu:'Коломбо — крепость VOC (подтверждённый внутренний участок)'}
  ],
 },
 {
  id:'ceylon-jaffna-fort',
  mask:[[[80.00818,9.66205],[80.00858,9.66205],[80.00858,9.66235],[80.00818,9.66235],[80.00818,9.66205]]],
  sources:[
   'https://www.cambridge.org/core/journals/antiquity/article/antiquity-of-jaffna-fort-new-evidence-from-postdisaster-archaeological-investigations-in-northern-sri-lanka/C55CDA3934CC5C18EE40B903734C7215',
   'https://dur.ac.uk/research/institutes-and-centres/ethics-cultural-heritage/unescochair/research/sri-lanka/',
   'https://bulletin.rijksmuseum.nl/article/download/9736/10237/16002'
  ],
  review:{
   reason:'The VOC took the Portuguese fortress of Jaffna after a siege in 1658. The clip is a limited interior witness at the documented fortress, not the modern Dutch rampart line or a historic frontier. Other 1658 coastal regions remain unresolved.',
   reasonRu:'VOC взяла португальскую крепость Джафны после осады в 1658 г. Показан ограниченный внутренний фрагмент на месте документированной крепости, не линия позднейших бастионов и не историческая граница. Остальное побережье 1658 г. остаётся неуточнённым.'
  },
  periods:[
   {source:9013,part:11,from:1658,to:1658,entity:'voc-jaffna-core',name:'Jaffna Fort (VOC, documented interior only)',nameRu:'Джафна — крепость VOC (подтверждённый внутренний участок)'}
  ],
 }
];
// The Portuguese fort at Jaffna preceded the documented Dutch conquest of
// 1658. Use only the same conservative interior witness, not a backdated
// Dutch fortress perimeter. Annual state is year-end. The rest of the coast
// remains explicitly mixed, outside the Portuguese imperial overlay.
const portugueseJaffnaCore={
 id:'ceylon-portuguese-jaffna-fort',
 mask:ceylonFortCores.find(c=>c.id==='ceylon-jaffna-fort').mask,
 sources:ceylonFortCores.find(c=>c.id==='ceylon-jaffna-fort').sources,
 review:{reason:'The Portuguese took Jaffna in 1619 and retained its fortress until the VOC siege and capture in 1658. The tiny interior witness is not a historical fortress perimeter or a coastal frontier. The remaining coast has uncertain internal boundaries; the Portuguese composite records the documented affiliation, not the entire mixed coastal region.',reasonRu:'Португальцы подчинили Джафну в 1619 г. и удерживали крепость до захвата VOC в 1658 г. Показан только малый внутренний участок, не периметр крепости и не граница побережья. Остальные прибрежные границы неизвестны. Связь с Португальской империей относится только к подтверждённому владению, не ко всей смешанной области.'},
 periods:[[8866,0,1640,1647],[8953,11,1648,1652],[9013,11,1653,1657]].map(([source,part,from,to])=>({source,part,from,to,entity:'portuguese-jaffna-core',name:'Portuguese Ceylon',nameRu:'Португальский Цейлон (подтверждённый участок Джафны)',memberOf:['(Portuguese Empire)']}))
};
export const documentedCores=[corsicaCore,malaccaCore,...ceylonFortCores,portugueseJaffnaCore];
// Whole-island attribution while a single documented colonial power
// administered Saint Martin. Union of Natural Earth 1:10m MAF and SXM;
// the modern internal border is deliberately discarded.
export const saintMartinSpanish={
 periods:[[8771,3,1633,1635],[8797,5,1636,1639],[8841,5,1640,1641],[8901,5,1642,1644],[8935,5,1645,1647]],
 sources:['https://www1.sintmaartengov.org/Documents/Policies/Spatial%20development%20Strategy%20%2B%20attachements%20-%20Policy%20department%202022%20-%20Final.pdf','https://www.sintmaartengov.org/Ministries/Departments/Documents/Integrated%20Cultural%20Policy%20Framework%20St%20Maarten.pdf',independentIslands.source.url],
 coastline:[[[[-63.14684,18.070299],[-63.14387,18.064683],[-63.134348,18.059475],[-63.130523,18.060248],[-63.115305,18.065375],[-63.107004,18.066962],[-63.107004,18.059475],[-63.118886,18.0515],[-63.112172,18.043036],[-63.097646,18.035956],[-63.030629,18.01911],[-63.017569,18.033391],[-63.010732,18.040839],[-63.011098,18.070746],[-63.017934,18.100531],[-63.017649,18.122138],[-63.031402,18.121894],[-63.052113,18.116848],[-63.070872,18.110012],[-63.079091,18.104193],[-63.083811,18.087958],[-63.096099,18.078803],[-63.113759,18.074652],[-63.143625,18.074164],[-63.14684,18.070299]]]]
};
export const saintMartinFrench={
 periods:[[9135,4,1672,1676]],
 sources:['https://www.sintmaartenmuseum.org/national-symbols','https://www.scribd.com/document/693545600/History-of-Sint-Maarten-and-Saint-Martin-J-Hartog-Johannes-Hartog-A-H-Stronks-Theodor-Maxwell-1981-The-Sint-Maarten-Jaycees-Cb35736','https://rulers.org/hist/sainm.htm',independentIslands.source.url],
 coastline:saintMartinSpanish.coastline,
};
export const tobagoDutch={
 periods:[[9029,1,1659,1661],[9090,1,1662,1664]],
 sources:['https://visittobago.gov.tt/local-culture-people-heritage/history-culture/historical-timeline','https://www.tha.gov.tt/info-hub/the-dutch-presence-in-tobago/','https://library2.nalis.gov.tt/greenstone/collect/hist3/index/assoc/HASH0100.dir/doc.pdf',independentIslands.source.url],
 coastline:[[[[-60.530507,11.35106],[-60.523061,11.343655],[-60.522084,11.318834],[-60.525543,11.288153],[-60.53303,11.266506],[-60.544179,11.26911],[-60.550364,11.26911],[-60.556508,11.254096],[-60.565297,11.252427],[-60.575266,11.255764],[-60.585113,11.25552],[-60.587066,11.251125],[-60.60204,11.231431],[-60.60558,11.230658],[-60.628774,11.216539],[-60.636057,11.210761],[-60.647125,11.204169],[-60.659779,11.204291],[-60.671864,11.206732],[-60.681304,11.207099],[-60.74177,11.177069],[-60.759511,11.172919],[-60.786448,11.14997],[-60.803334,11.143256],[-60.810414,11.159247],[-60.825429,11.151801],[-60.839345,11.15412],[-60.847524,11.163967],[-60.845204,11.179145],[-60.836741,11.183336],[-60.822865,11.185533],[-60.809926,11.19066],[-60.80427,11.203681],[-60.794342,11.21662],[-60.709706,11.271308],[-60.69164,11.288886],[-60.681304,11.296454],[-60.668609,11.302924],[-60.635813,11.314846],[-60.607574,11.320705],[-60.595815,11.327297],[-60.583648,11.329535],[-60.567738,11.320299],[-60.560374,11.321194],[-60.541331,11.343411],[-60.530507,11.35106]]]]
};
export function buildDocumentedCore(outline,definition){
 const coordinates=polygonClipping.intersection(outline,definition.mask);
 assert.ok(coordinates.length&&polygonClipping.difference(outline,coordinates).length);
 return {type:'MultiPolygon',coordinates};
}
export function deriveSecondaryTerritorialReviews(features){
 const exclusions=[],restorations=[],pending=[],attributions=[];
 const exclude=(source,from,to,parts,reasonRu,url)=>{
  const f=features[source];assert.ok(f.properties.Type==='POLITY'&&f.properties.FromYear<=from&&f.properties.ToYear>=to);
  exclusions.push([source,rawParts(f).length,from,parts,'Reviewed dated source-component attribution; see linked evidence.',reasonRu,url,to]);
 };
 for(const [source,target,from,to,parts,winners,reason,url,additionalSources=[]] of [...secondaryExactReviews,...thirdExactReviews,...fourthExactReviews,...fifthExactReviews,...sixthExactReviews,...provisionalExactReviews]){
  const f=features[source],t=features[target];assert.ok(t.properties.Type==='POLITY'&&t.properties.FromYear<=from&&t.properties.ToYear>=to&&parts.length===winners.length);
  for(const [i,part] of parts.entries()){
   const hash=componentHash(rawParts(f)[part]);assert.equal(hash,componentHash(rawParts(t)[winners[i]]));
   attributions.push({source:target,part:winners[i],hash,group:provisionalExactReviews.some(r=>r[0]===source&&r[1]===target&&r[2]===from)?'Вероятная принадлежность — датировка не установлена':'Историческая принадлежность',from,to,reason,sources:[url,...additionalSources]});
  }
  exclude(source,from,to,parts,reason,url);
 }
 for(const [source,target,from,to,parts,counterparts,title,reason,url,additionalSources=[]] of exactConflictReviews){
  const a=features[source],b=features[target];assert.equal(parts.length,counterparts.length);
  for(const [i,part] of parts.entries()){
   const left=rawParts(a)[part],right=rawParts(b)[counterparts[i]],hash=componentHash(left);assert.equal(hash,componentHash(right));
   for(const [index,p,polygon,other] of [[source,part,left,b],[target,counterparts[i],right,a]])pending.push({source:index,part:p,from,to,hash,group:exactConflictGroupPrefix+title,reason,counterpartName:other.properties.Name,evidence:url,sources:[url,...additionalSources],geometry:{type:'Polygon',coordinates:polygon}});
  }
  exclude(source,from,to,parts,reason,url);exclude(target,from,to,counterparts,reason,url);
 }
 const reasonRu='Коморские острова не входили во Французскую Индию в этот период. Франция вступила во владение Майоттой в 1843 году; протектораты других островов относятся к 1886 году. Береговой контур не подтверждает точную внутреннюю границу или непрерывность одной династии.';
 const decision=(entity,name,nameRu,reason=reasonRu)=>({entity,name,nameRu,reason:'Reviewed island attribution; the historical internal jurisdictions are approximate, not a surveyed political boundary.',reasonRu:reason,sources:[comoroTreaties,comoroHistory]});
 const local=[decision('historical-mayotte','Mayotte (local rulers)','Майотта (местные правители)'),decision('historical-moheli','Mohéli (local rulers)','Мохели (местные правители)'),decision('historical-anjouan','Anjouan (sultanate)','Анжуан (султанат)')];
 const restore=(source,part,from,to,d)=>{
  const polygon=rawParts(features[source])[part],hash=componentHash(polygon);
  restorations.push({source,part,from,to,hash,group:'Коморы',decision:d,geometry:{type:'MultiPolygon',coordinates:[polygon]}});
 };
 for(const [source,first,from,to] of earlyComorosRoutes){
  const f=features[source];assert.equal(f.properties.Name,'French India');
  for(let i=0;i<4;i++)assert.equal(componentHash(rawParts(f)[first+i]),earlyComorosHashes[i]);
  exclude(source,from,to,[first,first+1,first+2,first+3],reasonRu,comoroTreaties);
  for(let i=0;i<3;i++)if(source!==11329||i!==0)restore(source,first+i,from,to,local[i]);
  // School-scale collective region, never a single historical state.
  restore(source,first+3,from,to,territorialResolutions.componentRestorations[earlyComorosHashes[3]]);
 }
 assert.equal(componentHash(rawParts(features[11329])[1]),earlyComorosHashes[0]);assert.equal(componentHash(rawParts(features[11399])[8]),earlyComorosHashes[0]);
 exclude(11329,1842,1842,[1],reasonRu,comoroTreaties);exclude(11399,1842,1842,[8],reasonRu,comoroTreaties);
 restore(11329,1,1840,1840,local[0]);restore(11329,1,1841,1842,decision('historical-mayotte','Mayotte (cession treaty pending ratification)','Майотта (договор уступки, до ратификации)','Договор уступки подписан 25 апреля 1841 года; ратификация и фактическое вступление Франции во владение — 1843 год.'));
 exclude(11329,1840,1845,[6],'Французская колонистская экспедиция в Акароа прибыла после провозглашения британского суверенитета над Южным островом; отдельного французского владения не возникло.','https://nzhistory.govt.nz/french-pipped-at-akaroa-british-sovereignty-proclaimed-over-the-south-island-again');
 return {exclusions,restorations,pending,attributions};
}

const ceylonCoastalSources=[
 'https://www.archives.gov.lk/online-exhibits/path-to-freedom/1-1815-convention',
 'https://www.archives.gov.lk/our-catalogues',
 'https://researchbriefings.files.parliament.uk/documents/RP09-51/RP09-51.pdf',
 'https://cdn.nationalarchives.gov.uk/documents/migratedarchives-2.guidance.pdf',
];
const ceylonEarlySources=[...ceylonCoastalSources,
 'https://www.cambridge.org/core/journals/transactions-of-the-royal-historical-society/article/representative-institutions-and-parliamentary-culture-in-the-portuguese-and-spanish-empires-c-1500c-1700/F21F4E68DCE923AE9E714057D6346F81',
 'https://bulletin.rijksmuseum.nl/article/download/9736/10237/16002',
];
export const ceylonEarlyRoutes=[[8721,1629,1631,[60,61,62]],[8769,1632,1635,[59,60,61]],[8785,1636,1637,[56,57,58]]];
// Exact, contemporaneous Cliopatria components, not modern island outlines.
// The eastern coastal parts already attributed to Kandy through 1664 must
// remain outside these VOC routes. The source is pinned by SHA-256.
export const ceylonCoastalRoutes=[
 [9054,1659,1661,[5,8]],[9066,1662,1664,[6,9]],[9066,1665,1669,[6,7,8,9]],
 [9099,1670,1672,[7,8,9,10]],[9173,1673,1676,[8,9,10,11]],[9196,1677,1682,[8,9,10,11]],
 [9246,1683,1686,[1,2,3,4]],[9277,1687,1690,[1,2,3,4,5]],[9324,1691,1699,[1,2,3,4,5]],
 [9403,1700,1701,[1,2,3,4,5]],[9416,1702,1705,[1,2,3,4,5]],[9472,1706,1708,[1,2,3,4,5]],
 [9499,1709,1712,[1,2,3,4,5]],[9545,1713,1720,[0,1,2,3,4]],[9622,1721,1733,[0,1,2,3,4]],
 [9695,1734,1743,[0,1,2,3,4]],[9828,1744,1756,[0,1,2,3,4]],[9924,1757,1761,[0,1,2,3,4]],
 [9980,1762,1762,[0,1,2,3,4]],[10032,1763,1768,[0,1,2,3,4]],[10068,1769,1774,[9]],
 [10125,1775,1779,[10]],[10214,1780,1787,[11]],[10255,1788,1790,[10]],[10300,1791,1793,[9]],
 [10396,1794,1795,[11]],[10404,1796,1796,[20]],[10456,1797,1798,[20]],[10499,1799,1799,[19]],
 [10560,1800,1801,[18]],[10560,1802,1802,[18]],[10575,1803,1804,[19]],[10625,1805,1805,[30]],
 [10702,1806,1806,[31]],[10728,1807,1808,[32]],[10763,1809,1810,[33]],[10798,1811,1813,[34]],
 [10944,1814,1814,[35]],
];
export function deriveCeylonCoastalReviews(features,existingExclusions){
 const exclusions=[],restorations=[],transfers=[];
 const islandPart=polygon=>polygon.every(r=>r.every(([x,y])=>x>=79.4&&x<=82&&y>=5.65&&y<=10));
 const coastDecision=(from)=>{
  const dutch=from<1796,crown=from>=1802;
  return {entity:dutch?'dutch-ceylon-coast':'british-ceylon-coast',name:dutch?'Dutch Ceylon':'British Ceylon',nameRu:dutch?'Нидерландский Цейлон (прибрежные владения)':'Британский Цейлон (прибрежные владения)',memberOf:[dutch?'(Dutch Republic)':'(British Empire)'],reason:`Separate contemporaneous coastal components from the metropolitan aggregate; Kandy remained independent until 1815. ${dutch?'VOC territories.':crown?'Crown colony from 1802.':'British occupation and administration from 1796.'} Source coastline and inland boundaries remain approximate.`,reasonRu:`Прибрежные компоненты выделены из сводного контура империи. Канди сохраняло независимость до 1815 года. ${dutch?'Владения VOC.':crown?'Коронная колония с 1802 года.':'Британская оккупация и управление с 1796 года.'} Исторические береговые и внутренние границы источника приблизительны.`,sources:ceylonCoastalSources};
 };
 const exclude=(source,from,to,parts,decision)=>{
  const f=features[source];assert.ok(f.properties.FromYear<=from&&f.properties.ToYear>=to&&parts.every(p=>islandPart(rawParts(f)[p])));
  for(let y=from;y<=to;y++){const old=new Set(exclusionsFor(source,y,existingExclusions).flatMap(r=>r[3]));assert.ok(parts.every(p=>!old.has(p)),`Ceylon component previously excluded ${source}/${y}`);}
  exclusions.push([source,rawParts(f).length,from,parts,decision.reason,decision.reasonRu,decision.sources[0],to]);
 };
 for(const [source,from,to,parts] of ceylonCoastalRoutes){
  const f=features[source],d=coastDecision(from);assert.equal(f.properties.Name,from<1796?'Dutch Republic':'British Empire');assert.equal(f.properties.Type,'POLITY');
  exclude(source,from,to,parts,d);
  const coordinates=parts.map(p=>rawParts(f)[p]);restorations.push({source,part:parts[0],parts,from,to,hash:sha256(JSON.stringify(coordinates)),group:'Цейлон — побережье',decision:d,geometry:{type:'MultiPolygon',coordinates}});
 }
 const early={entity:'portuguese-ceylon-coast',name:'Portuguese Ceylon',nameRu:'Португальский Цейлон (прибрежные владения)',memberOf:['(Portuguese Empire)','(Spanish Empire)'],reason:'Portuguese coastal administration under the shared Iberian monarch, before the Dutch capture of Batticaloa in 1638. Kandy remained independent. The contemporaneous source coast is approximate.',reasonRu:'Португальская прибрежная администрация при общем монархе Иберийской унии до захвата Баттикалоа голландцами в 1638 году. Канди независимо. Современный указанной эпохе контур источника приблизителен.',sources:ceylonEarlySources,preserveCoastalParts:true};
 for(const [source,from,to,parts] of ceylonEarlyRoutes){
  assert.equal(features[source].properties.Name,'Spanish Empire');exclude(source,from,to,parts,early);
  const coordinates=parts.map(p=>rawParts(features[source])[p]);restorations.push({source,part:parts[0],parts,from,to,hash:sha256(JSON.stringify(coordinates)),group:'Цейлон — побережье',decision:early,geometry:{type:'MultiPolygon',coordinates}});
  for(const [target,f] of features.entries()){
   const p=f.properties;if(p.Name!=='(Portuguese Empire)'||p.FromYear>to||p.ToYear<from)continue;
   assert.ok(p.Components.includes('Portuguese Ceylon'));const old=rawParts(f).flatMap((poly,part)=>islandPart(poly)?[part]:[]);assert.ok(old.length);
   const start=Math.max(from,p.FromYear),end=Math.min(to,p.ToYear);exclude(target,start,end,old,early);
   for(const part of parts)transfers.push({target,source,part,from:start,to:end,decision:early});
  }
 }
 const portuguese={reason:'Portuguese rule in Ceylon ended in 1658; remove the stale island component.',reasonRu:'Португальские владения на Цейлоне ликвидированы в 1658 году; удалён устаревший компонент острова.',sources:ceylonCoastalSources};
 assert.equal(features[9013].properties.Name,'Portuguese Colonies');exclude(9013,1659,1661,[11],portuguese);
 // Composite and relation outlines previously included the inland kingdom.
 // Replace only their Sri Lankan parts with the reviewed same-year coast.
 for(const [target,f] of features.entries()){
  const p=f.properties;if(p.ToYear<1659||p.FromYear>1814||!p.Components)continue;
  const dutch=p.Name==='(Dutch Republic)'&&p.FromYear<=1795;
  const brit=p.Components.includes('British Ceylon')&&p.ToYear>=1796;
  const portug=p.Name==='(Portuguese Empire)'&&p.Components.includes('Portuguese Ceylon');
  if(!dutch&&!brit&&!portug)continue;
  const old=rawParts(f).flatMap((poly,part)=>islandPart(poly)?[part]:[]);assert.ok(old.length,`Missing island overlay ${target}`);
  if(portug){exclude(target,Math.max(1659,p.FromYear),Math.min(1814,p.ToYear),old,portuguese);continue;}
  for(const [source,start,end,parts] of ceylonCoastalRoutes){
   if(dutch!==(start<1796))continue;
   const from=Math.max(start,p.FromYear),to=Math.min(end,p.ToYear);if(from>to)continue;
   const decision={...coastDecision(from),preserveCoastalParts:true};exclude(target,from,to,old,decision);
   for(const part of parts)transfers.push({target,source,part,from,to,decision});
  }
 }
 assert.equal(restorations.reduce((n,r)=>n+r.to-r.from+1,0),165);
 return {exclusions,restorations,transfers};
}

const ceylonWarSources=[
 'https://eprints.soas.ac.uk/33621/1/11010382.pdf',
 'https://www.sciencedirect.com/org/science/article/pii/S0006229480000093',
 'https://bulletin.rijksmuseum.nl/article/download/9736/10237/16002',
 'https://ccf.gov.lk/heritage-sites/galle-fort/',
];
// Order is Batticaloa, western/ northern coast, Trincomalee. The western
// component spans several opposing fort administrations after 1640.
export const ceylonWarRoutes=[[8785,1638,1639,56,57,58],[8866,1640,1647,12,0,13],[8953,1648,1652,10,11,12],[9013,1653,1658,10,11,12]];
export function deriveCeylonWarReviews(features,existingExclusions){
 const exclusions=[],restorations=[],transfers=[],pending=[];
 const islandPart=polygon=>polygon.every(r=>r.every(([x,y])=>x>=79.4&&x<=82&&y>=5.65&&y<=10));
 const d=(reason,reasonRu)=>({reason,reasonRu,sources:ceylonWarSources});
 const exclude=(source,from,to,parts,decision)=>{
  const f=features[source];assert.ok(f.properties.FromYear<=from&&f.properties.ToYear>=to&&parts.every(p=>islandPart(rawParts(f)[p])));
  for(let y=from;y<=to;y++){const old=new Set(exclusionsFor(source,y,existingExclusions).flatMap(r=>r[3]));assert.ok(parts.every(p=>!old.has(p)),`Previously excluded war component ${source}/${y}`);}
  exclusions.push([source,rawParts(f).length,from,parts,decision.reason,decision.reasonRu,decision.sources[0],to]);
 };
 const uncertain=(source,part,from,to,decision)=>{
  const polygon=rawParts(features[source])[part];exclude(source,from,to,[part],decision);
  pending.push({source,part,from,to,hash:componentHash(polygon),group:'Цейлон — война VOC',reason:decision.reasonRu,counterpartName:'Португалия / VOC / Канди',evidence:decision.sources[0],sources:decision.sources,geometry:{type:'Polygon',coordinates:polygon}});
 };
 const early={...d('Portuguese coastal possessions still held after the capture of Batticaloa in 1638 and before the capture of Trincomalee in 1639 and Galle in 1640. The outline is generalized.','Португальские прибрежные владения после потери Баттикалоа в 1638 г., Тринкомале в 1639 г. и до захвата Галле в 1640 г. Исходные границы приблизительны.'),entity:'portuguese-ceylon-coast',name:'Portuguese Ceylon',nameRu:'Португальский Цейлон (прибрежные владения)',memberOf:['(Portuguese Empire)','(Spanish Empire)'],preserveCoastalParts:true};
 for(const [source,from,to,batti,west,trinco] of ceylonWarRoutes){
  const f=features[source];assert.equal(f.properties.Name,from<1640?'Spanish Empire':'Portuguese Colonies');
  if(from===1638){for(const year of [1638,1639]){
   const parts=year===1638?[west,trinco]:[west],coordinates=parts.map(p=>rawParts(f)[p]);exclude(source,year,year,parts,early);
   restorations.push({source,part:parts[0],parts,from:year,to:year,hash:sha256(JSON.stringify(coordinates)),group:'Цейлон — побережье',decision:early,geometry:{type:'MultiPolygon',coordinates}});
   for(const part of parts)transfers.push({target:8788,source,part,from:year,to:year,decision:early});
  }}else uncertain(source,west,from,to,d('The 1640–1658 source outline combines opposing coastal possessions, including Galle, Colombo and Jaffna. The 1645 treaty and later fort captures do not establish its complete internal borders.','Контур 1640–1658 гг. объединяет владения противоборствующих сторон, в том числе Галле, Коломбо и Джафну. Договор 1645 г. и последующие захваты фортов не устанавливают все внутренние границы.'));
  for(const [part,capture,handed,port] of [[batti,1638,1642,'Batticaloa'],[trinco,1639,1640,'Trincomalee']]){
   const begin=Math.max(from,capture),end=Math.min(to,handed-1);
   if(begin<=end)uncertain(source,part,begin,end,d(`${port}: captured by VOC in ${capture}, passed to Kandy in ${handed}; the extent of temporary Dutch rule is not known.`,`${port==='Batticaloa'?'Баттикалоа':'Тринкомале'}: захвачена VOC в ${capture} г., передана Канди в ${handed} г.; границы временной нидерландской администрации не установлены.`));
   const start=Math.max(from,handed);if(start>to)continue;
   const decision=d(`${port}: the fort was handed to Kandy in ${handed}; the contemporaneous eastern component is retained as an approximate regional attribution, not a surveyed boundary or proof of direct garrison administration throughout.`,`${port==='Batticaloa'?'Баттикалоа':'Тринкомале'}: крепость передана Канди в ${handed} г.; современный эпохе восточный компонент сохранён как приблизительная атрибуция региона, а не точно установленная граница или доказательство управления всей областью из гарнизона.`);
   exclude(source,start,to,[part],decision);transfers.push({source,part,target:8828,from:start,to,decision});
  }
 }
 // The empire overlay showed the inland kingdom as Portuguese Ceylon.
 // Remove that inland area even when the coastal boundary remains unresolved.
 for(const [target,f] of features.entries()){
  const p=f.properties;if(p.Name!=='(Portuguese Empire)'||p.FromYear>1658||p.ToYear<1638||!p.Components.includes('Portuguese Ceylon'))continue;
  const parts=rawParts(f).flatMap((poly,part)=>islandPart(poly)?[part]:[]);assert.ok(parts.length);
  exclude(target,Math.max(1638,p.FromYear),Math.min(1658,p.ToYear),parts,early);
 }
 assert.equal(features[8816].properties.Name,'(Spanish Empire)');
 for(const [part,from] of [[70,1638],[72,1639]])exclude(8816,from,1639,[part],early);
 assert.equal(restorations.reduce((n,r)=>n+r.parts.length,0),3);assert.equal(transfers.filter(t=>t.target===8828).reduce((n,r)=>n+r.to-r.from+1,0),36);assert.equal(pending.reduce((n,r)=>n+r.to-r.from+1,0),24);
 return {exclusions,restorations,transfers,pending};
}

const capeSource='https://sahistory.org.za/article/batavian-republic-1803-1806';
const sierraSource='https://www.parliament.gov.sl/uploads/other_resources/TRCVolume3A.pdf';
const seychellesSource='https://seychellesnationalmuseums.org/history/';
const gambiaSource='https://www.cambridge.org/core/books/abs/political-history-of-the-gambia-18161994/constitutional-change-in-the-gambia-18161994/90E1B0F127CA3D62479566082FC0EA3D';
const socotraSource='https://qdl.qa/en/archive/81055/vdc_100023462214.0x00004f';
const goreeSource='https://www.cambridge.org/core/books/abs/political-history-of-the-gambia-18161994/merchants-and-recaptives-the-origins-of-modern-politics-181686/0343E946F8D5DFBB14438F4D2D8E2EA9';
const capeDecision=(entity,name,nameRu,reason,reasonRu,sources,memberOf=['(British Empire)'])=>({entity,name,nameRu,reason,reasonRu,sources,memberOf});
export const capeTerritories={
 company:capeDecision('sierra-leone-company','Sierra Leone Company settlement','Поселение Компании Сьерра-Леоне','The Freetown settlement belonged to the Sierra Leone Company until Crown administration began in 1808; the source outline is not a surveyed boundary.','Поселение Фритаун управлялось Компанией Сьерра-Леоне до перехода под управление короны в 1808 г.; исходный контур не является точно установленной границей.',[sierraSource,'https://sierraleonepublicarchives.gov.sl/Public/about.php']),
 sierra:capeDecision('sierra-leone-crown','Sierra Leone (Crown colony)','Сьерра-Леоне (коронная колония)','British Crown administration dates from 1808, initially around Freetown; the inland Protectorate dates from 1896. This historical source outline is approximate and does not establish direct rule over the entire mapped interior.','С 1808 г. существовала британская коронная колония, первоначально вокруг Фритауна; протекторат внутренних земель образован в 1896 г. Исходный приблизительный контур не доказывает прямое управление всей обозначенной внутренней областью.',[sierraSource,'https://tourism.gov.sl/history-of-sierra-leone/']),
 seychelles:capeDecision('seychelles-mauritius','Seychelles (dependency of Mauritius)','Сейшелы (зависимая территория Маврикия)','British possession in 1811, formally ceded in 1814; administered through Mauritius until 1903. This generalized source component depicts only a portion of the archipelago, not its full extent.','Британское владение с 1811 г., официальная уступка в 1814 г.; управление через Маврикий до 1903 г. Генерализованный исходный компонент не охватывает весь архипелаг.',[seychellesSource,'https://cdn.nationalarchives.gov.uk/documents/migrated-archives-5-guidance.pdf']),
 gambia:capeDecision('gambia-settlements','Gambia (British settlements)','Гамбия (британские поселения)','Bathurst founded in 1816; colonial administration dates from 1821. The source component is approximate, not proof of the boundaries of the later protectorate.','Батерст основан в 1816 г.; колониальное управление с 1821 г. Приблизительный компонент источника не подтверждает границы позднейшего протектората.',[gambiaSource,'https://cdn.nationalarchives.gov.uk/documents/migratedarchives-2.guidance.pdf']),
 socotra:capeDecision('mahra-socotra','Socotra (Mahra Sultanate)','Сокотра (султанат Махра)','The 1834 coaling arrangement and subsequent negotiations did not transfer sovereignty over Socotra; a British garrison did not make the entire island a Cape Colony possession. The generalized source island is retained under its local ruler.','Соглашение 1834 г. о снабжении углём и переговоры не передали суверенитет над Сокотрой; присутствие гарнизона не превращало остров в Капскую колонию. Сохранён генерализованный контур острова под местной властью.',[socotraSource,'https://whc.unesco.org/document/168954'],[]),
};
// Indexes of geographically separate source components. South African
// mainland parts are deliberately not changed by this attribution pass.
export const capeTerritoryRoutes=[
 [10461,1,-1,-1,-1],[10769,1,-1,-1,2],[10804,2,1,-1,3],
 [11041,2,1,3,-1],[11083,2,1,3,-1],[11123,2,1,3,-1],[11183,2,1,3,-1],
 [11248,2,1,4,-1],[11341,2,1,3,-1],[11465,2,1,3,-1],[11513,2,1,3,-1],[11590,2,1,3,-1],
 [11909,4,3,5,-1],[11962,6,5,7,-1],[11996,6,5,7,-1],
];
export function deriveCapeTerritoryReviews(features,existingExclusions){
 const exclusions=[],restorations=[],pending=[];
 const exclude=(source,from,to,parts,d)=>{
  const f=features[source];assert.ok(f.properties.FromYear<=from&&f.properties.ToYear>=to&&parts.every(p=>rawParts(f)[p]));
  for(let y=from;y<=to;y++){const old=new Set(exclusionsFor(source,y,existingExclusions).flatMap(r=>r[3]));assert.ok(parts.every(p=>!old.has(p)),`Previously excluded Cape component ${source}/${y}`);}
  exclusions.push([source,rawParts(f).length,from,parts,d.reason,d.reasonRu,d.sources[0],to]);
 };
 const restore=(source,part,from,to,d)=>{
  const polygon=rawParts(features[source])[part];exclude(source,from,to,[part],d);
  restorations.push({source,part,from,to,hash:componentHash(polygon),group:'Капская колония — отдельные владения',decision:d,geometry:{type:'MultiPolygon',coordinates:[polygon]}});
 };
 const within=(polygon,x0,y0,x1,y1)=>polygon.every(r=>r.every(([x,y])=>x>=x0&&x<=x1&&y>=y0&&y<=y1));
 for(const [source,sierra,seychelles,gambia,goree] of capeTerritoryRoutes){
  const f=features[source],{Name,FromYear:from,ToYear:to}=f.properties;assert.equal(Name,'British Cape Colony');const parts=rawParts(f);
  assert.ok(within(parts[sierra],-14,6,-10,11));
  if(from<1808)restore(source,sierra,from,Math.min(1807,to),capeTerritories.company);
  if(to>=1808)restore(source,sierra,Math.max(from,1808),to,capeTerritories.sierra);
  if(seychelles>=0){assert.ok(within(parts[seychelles],55,-5,56,-4));restore(source,seychelles,from,to,capeTerritories.seychelles);}
  if(gambia>=0){assert.ok(within(parts[gambia],-17,12,-16,14));restore(source,gambia,from,to,capeTerritories.gambia);}
  if(goree>=0){
   const polygon=parts[goree];assert.ok(within(polygon,-18,14,-17,15));const hash=componentHash(polygon);
   const d={reason:'The polygon represents a broad mainland area near Dakar, not the island of Gorée. British occupation of Gorée ended in 1817. Neither a British nor a French polygon of this extent is established.',reasonRu:'Контур охватывает материковый район близ Дакара, а не остров Горе. Британская оккупация Горе завершилась в 1817 г. Ни британская, ни французская принадлежность всей исходной площади не установлена.',sources:[goreeSource,'https://whc.unesco.org/en/list/26/']};
   exclude(source,from,to,[goree],d);pending.push({source,part:goree,from,to,hash,group:'Горе — материковый контур',reason:d.reasonRu,counterpartName:'Горе / территория близ Дакара',evidence:d.sources[0],sources:d.sources,geometry:{type:'Polygon',coordinates:polygon}});
   // Remove the same unsupported mainland part from EVERY same-date British overlay.
   for(const [target,overlay] of features.entries()){
    const p=overlay.properties;if(!p.Components.includes('British Cape Colony')||p.FromYear>to||p.ToYear<from)continue;
    const matches=rawParts(overlay).flatMap((poly,j)=>componentHash(poly)===hash?[j]:[]);assert.equal(matches.length,1,`Missing Gorée overlay part ${target}`);
    exclude(target,Math.max(from,p.FromYear),Math.min(to,p.ToYear),matches,d);
   }
  }
 }
 const source=11248,part=3,polygon=rawParts(features[source])[part],d=capeTerritories.socotra;assert.ok(within(polygon,53,12,55,13));
 restore(source,part,1834,1839,d);const hash=componentHash(polygon);
 for(const [target,overlay] of features.entries()){
  const p=overlay.properties;if(!p.Components.includes('British Cape Colony')||p.FromYear>1839||p.ToYear<1834)continue;
  const matches=rawParts(overlay).flatMap((poly,j)=>componentHash(poly)===hash?[j]:[]);assert.equal(matches.length,1,`Missing Socotra overlay part ${target}`);
  exclude(target,Math.max(1834,p.FromYear),Math.min(1839,p.ToYear),matches,d);
 }
 assert.equal(restorations.reduce((n,r)=>n+r.to-r.from+1,0),233);assert.equal(pending.reduce((n,r)=>n+r.to-r.from+1,0),11);
 return {exclusions,restorations,pending};
}

// Preserve separate Novgorod administration; no reconstructed boundary.
export function deriveNovgorodCoveredCellExclusion(features,existingExclusions=[]){
 const source=features[4369],p=source.properties;
 assert.ok(p.Name==="Kievan Rus'"&&p.Wikidata==='Q1108445'&&p.Type==='POLITY'&&!p.Components&&!p.MemberOf&&p.FromYear===1040&&p.ToYear===1235);
 assert.equal(sha256(JSON.stringify(source.geometry)),'e3747d1fe46cb4b38e187d0e11260c24991ff5e8b53d6007d8082bf1b027999d');
 const parts=rawParts(source),selected=[4,5,6]; assert.equal(parts.length,7);
 const hashes=['18987e99dd224ce6f8c8a80b52fd88bcc5b3b446f5e826100794aa6c5a800206','63c3f8f31ec21bc751fc3224e2f7061180234ffabf815ac5fd385f492877c1bb','22dec9d647224b30d437523fd8fe7d469cd1e5385b1fe4aacc3f8ce77f0dcb96'];
 selected.forEach((part,i)=>assert.equal(componentHash(parts[part]),hashes[i]));
 const local='04ffd84abd30ad402043b97d700753f3b4d0128803105d9bd7def74226da9580';
 const witnesses=[[4800,1137,1138,local],[4841,1139,1187,local],[5134,1188,1201,'d3d979c66256bb2835f953dfa86a1ca8d0d2c25317175f9c4851b1992e429601'],[5244,1202,1215,local],[5423,1216,1219,'ce67af8beac57ace00a0a98778e71e2b23c6f76360a12bf56c6477da73435c56'],[5462,1220,1235,'2a67c182858e92d97bc82ad84d2924f0bb99bc91db4cdb84146f22a62178e0c2']];
 let next=1137;
 for(const [index,from,to,hash] of witnesses){
  assert.equal(from,next);next=to+1; const w=features[index],wp=w.properties;
  assert.ok(wp.Name==='Novgorod Republic'&&wp.Wikidata==='Q151536'&&wp.Type==='POLITY'&&!wp.Components&&!wp.MemberOf&&wp.FromYear<=from&&wp.ToYear>=to); assert.equal(sha256(JSON.stringify(w.geometry)),hash);
  for(const part of selected)assert.equal(partitionHistoricalGeometry([parts[part]],[rawParts(w)]).length,0,'local witness not fully covered');
  for(let y=from;y<=to;y++){
   assert.equal(reviewedGeometryParts({sourceIndex:index,from:y},existingExclusions),null,'covering source already cut');
   const old=reviewedGeometryParts({sourceIndex:4369,from:y},existingExclusions)??parts.map((_,part)=>({index:4369,part}));
   assert.ok(selected.every(part=>old.some(r=>r.index===4369&&r.part===part)),'already excluded cell');
  }
 }
 assert.equal(next,1236);
 return [4369,7,1137,selected,'Three detached generalized cells in the residual Rus polity are wholly covered by the separate same-year Novgorod source. Exclude only the redundant fill after the 1136 conventional milestone, not any other part or source boundary.','В каждом году после условного рубежа 1136 г. три отсоединённые ячейки общей заливки Руси полностью покрываются современной им отдельной исходной записью Новгорода. Исключается только дублирующая заливка Руси; новгородский контур остаётся кандидатом, не подтверждённой административной границей.','https://eprints.bournemouth.ac.uk/23438/1/01%20Novgorod%20IV.pdf',1235];
}

export function deriveMedievalAndUnionReviews(features,existingExclusions){
 const exclusions=[],transfers=[],pending=[],groupRebuilds=[];
 const d=(reason,reasonRu,sources)=>({reason,reasonRu,sources});
 const all=source=>rawParts(features[source]).map((_,part)=>part);
 const exclude=(source,from,to,parts,decision)=>{
  const f=features[source];assert.ok(f.properties.FromYear<=from&&f.properties.ToYear>=to&&parts.every(p=>rawParts(f)[p]));
  for(let y=from;y<=to;y++){const old=new Set(exclusionsFor(source,y,existingExclusions).flatMap(r=>r[3]));assert.ok(parts.every(p=>!old.has(p)),`Previously excluded historic component ${source}/${y}`);}
  exclusions.push([source,rawParts(f).length,from,parts,decision.reason,decision.reasonRu,decision.sources[0],to]);
 };
 const move=(source,target,from,to,parts,decision)=>{exclude(source,from,to,parts,decision);for(const part of parts)transfers.push({source,target,part,from,to,decision});};
 const rebuild=(target,from,to,refs,decision)=>{
  assert.ok(features[target].properties.Components&&features[target].properties.FromYear<=from&&features[target].properties.ToYear>=to);
  const parts=refs.flatMap(([index,selection])=>{const f=features[index];assert.ok(f.properties.FromYear<=from&&f.properties.ToYear>=to);return (selection??all(index)).map(part=>({index,part}));});
  assert.ok(parts.length&&new Set(parts.map(p=>`${p.index}/${p.part}`)).size===parts.length);
  groupRebuilds.push({target,from,to,parts,decision});
 };
 exclusions.push(deriveNovgorodCoveredCellExclusion(features,existingExclusions));
 const song=d('The dated conquests of Northern Song replace the obsolete independent polity with the same-year source components. Boundaries are generalized; no day-level claim.','Датированные завоевания Северной Сун заменяют устаревшую самостоятельную политию исходными компонентами того же года. Границы генерализованы; без утверждения о контроле на конкретный день.',[SONG_REUNIFICATION,SONG_CHRONOLOGY]);
 assert.equal(componentHash(rawParts(features[3861])[0]),componentHash(rawParts(features[3909])[0]));
 for(const [source,target,from] of songAnnexations){const to=features[source].properties.ToYear,decision=source===3932?{...song,allowSourceOverlap:true,group:'Сун — объединение'}:song;move(source,target,from,to,all(source),decision);}
 for(const target of [3863,3963]){
  const f=features[target],names=f.properties.Components.split(';');
  for(let year=f.properties.FromYear;year<=f.properties.ToYear;year++){
   const active=names.filter(n=>year<SONG_ENDS[n]);if(!active.length)continue;
   const refs=active.map(name=>{const matches=features.flatMap((x,index)=>x.properties.Name===name&&x.properties.FromYear<=year&&x.properties.ToYear>=year?[[index]]:[]);assert.equal(matches.length,1,`${name}/${year}`);return matches[0];});
   rebuild(target,year,year,refs,song);
  }
 }
 const maine=d('Maine passed to the counts of Anjou in 1110; the English political aggregate is rebuilt from the contemporary Norman England record alone.','Мэн перешёл графам Анжу в 1110 г.; английский сводный слой восстановлен только из записи Нормандской Англии того же года.',[MAINE_FULK]);
 rebuild(4739,1111,1143,[[4734]],maine);
 const normandy=d('Geoffrey of Anjou completed the conquest of Normandy in 1144. The contemporary Norman French component is reassigned to Geoffrey; original source outline remains approximate.','Жоффруа Анжуйский завершил завоевание Нормандии в 1144 г. Французский компонент того же года отнесён к его владениям; исходная граница приблизительна.',[NORMANDY_GEOFFREY,'https://fasg.org/projects/henryproject/data/geoff005.htm']);
 move(4734,4893,1144,1146,[0],normandy);transfers.push({source:4734,target:4880,part:0,from:1144,to:1146,decision:normandy});
 rebuild(4739,1144,1146,[[4734,[1]]],normandy);
 const british=d('The 1707 union replaced the English state and composite. Rebuild the British overlay from the same-year metropolitan and colonial footprints, including the nonduplicated supplemental parts.','Уния 1707 г. заменила английское государство и сводный контур. Британский слой восстановлен из метрополии и колоний того же года, включая недублирующие дополнительные части.',[UNION_1707]);
 rebuild(9441,1707,1708,[[9438],[9449],[9410]],british);
 rebuild(9507,1709,1712,[[9477],[9518],[9410,[14,24,27,28,29]]],british);
 const denia=d('The mainland taifa of Dénia was annexed by Zaragoza in 1076; its island polity survived independently. The source mainland component is attributed only where the contemporary regional contours do not compete.','Материковая тайфа Дения присоединена к Сарагосе в 1076 г., островная тайфа сохраняла самостоятельность. Материковый компонент отнесён только там, где исходные контуры того же времени не конфликтуют.',[DENIA_HISTORY,MALLORCA_HISTORY,TAIFA_HISTORY]);
 move(4524,4604,1077,1084,[0],denia);
 const ambiguous=d('The former Dénia mainland component overlaps the source Tortosa polity in 1085–93 and the boundary of the 1092 Almoravid takeover is not established.','Материковый контур бывшей Дении накладывается на исходную запись Тортосы в 1085–1093 гг.; пределы перехода к Альморавидам в 1092 г. не установлены.',[DENIA_HISTORY,TAIFA_HISTORY]);
 exclude(4524,1085,1093,[0],ambiguous);const polygon=rawParts(features[4524])[0];
 pending.push({source:4524,part:0,from:1085,to:1093,hash:componentHash(polygon),group:'Дения — материковый контур',reason:ambiguous.reasonRu,counterpartName:'Сарагоса / Альморавиды',evidence:ambiguous.sources[0],sources:ambiguous.sources,geometry:{type:'Polygon',coordinates:polygon}});
 const almoravid=d('The mainland taifa had fallen to the Almoravids by the end of the eleventh century. The contemporary successor outline covers more than 99% of this source component; the remaining border differences are not reconstructed.','К концу XI в. материковая тайфа перешла к Альморавидам. Контур преемника того же года охватывает более 99% исходного компонента; оставшиеся различия границ не реконструированы.',[DENIA_HISTORY,TAIFA_HISTORY]);
 exclude(4524,1094,1125,[0],almoravid);
 // By 1111 the only surviving member represented in this obsolete Iberian
 // mainland aggregate is the Balearic taifa. Keep its exact island shapes.
 rebuild(4744,1111,1115,[[4524,[1,2,3]]],denia);
 return {exclusions,transfers,pending,groupRebuilds};
}

// Independently sourced political/colonial transitions; the old outlines
// remain accessible as provenance. Repair only the specifically identified
// source parts, not entire modern country outlines.
export function deriveColonialAndSalonaReviews(features,existingExclusions){
 const exclusions=[],transfers=[],restorations=[],subtractions=[],pending=[],groupLinks=[];
 const d=(reason,reasonRu,sources)=>({reason,reasonRu,sources});
 const exclude=(source,from,to,parts,decision)=>{
  const f=features[source];assert.ok(f.properties.FromYear<=from&&f.properties.ToYear>=to&&parts.every(p=>rawParts(f)[p]));
  let range;
  for(let y=from;y<=to;y++){
   const previous=new Set(exclusionsFor(source,y,[...existingExclusions,...exclusions]).flatMap(r=>r[3]));
   const remaining=parts.filter(p=>!previous.has(p));if(!remaining.length){range=undefined;continue;}
   if(range&&range[7]===y-1&&JSON.stringify(range[3])===JSON.stringify(remaining))range[7]=y;
   else{range=[source,rawParts(f).length,y,remaining,decision.reason,decision.reasonRu,decision.sources[0],y];exclusions.push(range);}
  }
 };
 const restore=(source,part,from,to,decision)=>{exclude(source,from,to,[part],decision);const polygon=rawParts(features[source])[part];restorations.push({source,part,from,to,hash:componentHash(polygon),group:'Историческая атрибуция',decision,geometry:{type:'MultiPolygon',coordinates:[polygon]}});};
 const addParts=(source,target,from,to,parts,decision)=>{for(const part of parts)transfers.push({source,target,part,from,to,decision});};
 const india=d('The French Indian settlements were occupied by Britain in 1793; the 1802 Amiens provision was not implemented and actual restoration came in 1816–17. Correct the physical-control map without denying the French legal claims.','Французские поселения Индии заняты Великобританией в 1793 г.; положение Амьенского мира 1802 г. не было реализовано, фактическое возвращение состоялось в 1816–1817 гг. Исправляется карта фактического контроля, а не юридических притязаний.',[INDIA_OCCUPATION,INDIA_HISTORY]);
 const partialIndia={...india,allowSourceOverlap:true,group:'Индия — британская оккупация'};
 exclude(10351,1793,1793,[13,14,15,16,17],india);
 exclude(9759,1794,1814,[6,7,8,9,10],india);
 // In these intervals the British source omits part or all of a documented
 // occupied settlement. Preserve that contemporaneous source outline by union.
 for(const [source,from,to,parts,polity,overlay] of [[10351,1793,1793,[13,14,15,16],10346,10332],[9759,1799,1799,[6],10499,10481],[9759,1800,1802,[6,8],10560,10535],[9759,1803,1804,[10],10575,10607]]){
  addParts(source,polity,from,to,parts,partialIndia);addParts(source,overlay,from,to,parts,partialIndia);
 }
 const islands=d('The French imperial composite includes the same pre-annexation Comoro components already removed from its political source records; the unresolved island outlines must not reappear via the thematic layer.','Французский сводный контур включает те же доаннексионные компоненты Комор, которые уже исключены из политических записей; спорные острова не должны повторно появляться в тематическом слое.',[comoroTraditionalRegions]);
 for(const target of FRENCH_INDIA_GROUPS){const f=features[target],parts=rawParts(f).flatMap((p,i)=>p[0].every(([x,y])=>x>=43&&x<=45.3&&y>=-13.2&&y<=-11.2)?[i]:[]);assert.equal(parts.length,4);exclude(target,f.properties.FromYear,f.properties.ToYear,parts,islands);}
 // The pre-1846 imperial composites are not all in FRENCH_INDIA_GROUPS.
 // Remove only the pinned Ngazidja component from any French composite
 // during the local-sultanate interval, preserving the remaining geometry.
 const ngazidjaDecision=territorialResolutions.componentRestorations[earlyComorosHashes[3]];
 for(const [target,f] of features.entries()){
  const p=f.properties;
  if(!p.Components||! /French|France/.test(p.Name)||p.ToYear<1677||p.FromYear>1845)continue;
  const parts=rawParts(f).flatMap((polygon,i)=>componentHash(polygon)===earlyComorosHashes[3]?[i]:[]);
  if(parts.length)exclude(target,Math.max(p.FromYear,1677),Math.min(p.ToYear,1845),parts,ngazidjaDecision);
 }
 exclude(10339,1793,1793,[19,20,21,22,23],india);
 const salona=d('The Greek component centred on Amfissa and Delphi is not territory of the Republic of Florence. Salona passed to the Despot of Morea in 1402, to the Hospitallers in 1403, and back to Ottoman rule in 1410. The source outline is generalized.','Греческий компонент с Амфиссой и Дельфами не принадлежит Флорентийской республике. Салона перешла к Морейскому деспоту в 1402 г., к госпитальерам в 1403 г., вновь под власть османов в 1410 г. Исходный контур генерализован.',[SALONA_MUSEUM,SALONA_HISTORY]);
 const morea={...salona,entity:'salona-morea',name:'Salona (Despotate of Morea)',nameRu:'Салона (Морейский деспотат)',memberOf:[]};
 const hospitaller={...salona,entity:'salona-hospitaller',name:'Salona (Knights Hospitaller)',nameRu:'Салона (госпитальеры)',memberOf:[]};
 restore(6808,0,1402,1402,morea);restore(6808,0,1403,1406,hospitaller);restore(6924,0,1407,1409,hospitaller);
 exclude(6924,1410,1486,[0],salona);
 for(const [target,from,to] of [[6912,1410,1414],[6997,1422,1428]])addParts(6924,target,from,to,[0],salona);
 for(const target of [6814,6915,7015]){const f=features[target];const parts=rawParts(f).flatMap((p,i)=>capitalInsideCountry([22.38,38.525],{type:'Polygon',coordinates:p})?[i]:[]);assert.equal(parts.length,1);exclude(target,f.properties.FromYear,f.properties.ToYear,parts,salona);}
 const dutch=d('The source Portuguese aggregate incorrectly includes Dutch trading settlements in Essequibo and the Hudson valley. Both precede the later Dutch West India Company colony; the precise imported regional boundaries are not verified.','Исходный португальский контур ошибочно включает нидерландские торговые поселения Эссекибо и долины Гудзона. Оба предшествуют более поздней колонии Вест-Индской компании; точные исходные региональные границы не подтверждены.',[DUTCH_GUYANA,DUTCH_HUDSON]);
 const essequibo={...dutch,entity:'dutch-essequibo',name:'Essequibo (Dutch settlements)',nameRu:'Эссекибо (нидерландские поселения)',memberOf:[]};
 restore(8648,0,1619,1621,essequibo);restore(8648,1,1619,1621,{...dutch,entity:'dutch-hudson-trading-posts',name:'Dutch Hudson River settlements',nameRu:'Нидерландские поселения на Гудзоне',memberOf:[]});
 restore(8670,0,1622,1625,essequibo);restore(8712,0,1626,1628,essequibo);exclude(8663,1619,1628,[0,4],dutch);
 const guiana={...essequibo,reason:'Dutch trading settlements in Essequibo formed a separate colonial territory from New Netherland; the source outline is not a verified seventeenth-century border.',reasonRu:'Нидерландские поселения в Эссекибо образовывали отдельное колониальное владение и не являлись частью Новых Нидерландов. Исходная граница XVII века не подтверждена.',sources:[DUTCH_GUYANA,DUTCH_WIC]};
 const brazil={...d('Dutch Brazil was a separate West India Company colony, not New Netherland. Its last occupied forts surrendered in January 1654. The contemporary source outlines are generalized.','Голландская Бразилия была отдельным владением Вест-Индской компании, а не частью Новых Нидерландов; последние укрепления капитулировали в январе 1654 г. Контуры источника генерализованы.',[DUTCH_BRAZIL,DUTCH_BRAZIL_CAPITULATION]),entity:'dutch-brazil',name:'Dutch Brazil (New Holland)',nameRu:'Голландская Бразилия (Новая Голландия)',memberOf:[]};
 const recife={...brazil,entity:'portuguese-recife',name:'Portuguese Brazil (Recife region)',nameRu:'Португальская Бразилия (район Ресифи)',reasonRu:'Последние нидерландские укрепления капитулировали в январе 1654 года. Район Ресифи возвращён Португалии; сохранён исходный обобщённый контур.'};
 const english={...d('England seized New Netherland in 1664, dividing it into New York and New Jersey. The source outline combines the regional English claims and does not establish exact colonial or indigenous boundaries.','Англия захватила Новые Нидерланды в 1664 г. и разделила их на Нью-Йорк и Нью-Джерси; исходный контур не устанавливает точные границы колоний и коренных народов.',[NEW_NETHERLAND_TRANSFER,'https://www.loc.gov/item/today-in-history/may-04/']),entity:'english-new-york-region',name:'English colonies of New York and New Jersey (source region)',nameRu:'Английские колонии Нью-Йорк и Нью-Джерси (сводный контур)',memberOf:[]};
 const uncertain=(source,part,from,to,group,reason,reasonRu,sources)=>{const decision=d(reason,reasonRu,sources),polygon=rawParts(features[source])[part];exclude(source,from,to,[part],decision);pending.push({source,part,from,to,hash:componentHash(polygon),group,reason:reasonRu,counterpartName:group,evidence:sources[0],sources,geometry:{type:'Polygon',coordinates:polygon}});};
 for(const [source,es,braz,tob,sint,abc,north] of [[8725,0,-1,1,2,[],3],[8771,1,0,2,3,[],4],[8797,1,0,-1,5,[2,3,4],6],[8841,1,0,-1,5,[2,3,4],6],[8901,1,0,-1,5,[2,3,4],6],[8935,1,0,-1,5,[2,3,4],6],[8973,1,0,-1,5,[2,3,4],6],[8998,1,0,-1,5,[2,3,4],6],[9029,0,-1,1,5,[2,3,4],6],[9090,0,-1,1,5,[2,3,4],6],[9135,0,-1,-1,4,[1,2,3],-1]]){
  const f=features[source],from=f.properties.FromYear,to=f.properties.ToYear;
  restore(source,es,from,to,from<1670?guiana:{...guiana,entity:'dutch-guiana',name:'Dutch Guiana (source region)',nameRu:'Нидерландская Гвиана (сводный контур)',reasonRu:'Сводный контур в Гвиане не является частью Новых Нидерландов; границы отдельных поселений требуют отдельной реконструкции.'});
  if(braz>=0){if(from<1654)restore(source,braz,from,Math.min(to,1653),brazil);if(to>=1654)restore(source,braz,Math.max(from,1654),to,recife);}
  if(north>=0&&to>=1664)restore(source,north,Math.max(from,1664),to,english);
  for(const [j,part] of abc.entries()){
   const [entity,name,nameRu,url]=[['curacao','Curaçao (Dutch colony)','Кюрасао (нидерландская колония)',DUTCH_CURACAO],['bonaire','Bonaire (Dutch colony)','Бонайре (нидерландская колония)',DUTCH_BONAIRE],['aruba','Aruba (Dutch colony)','Аруба (нидерландская колония)',DUTCH_ARUBA]][j];
   restore(source,part,from,to,{...d('The ABC islands were administered by the Dutch West India Company after the respective conquests in 1634–36, separately from the North American colony.','Острова АВС после завоеваний 1634–1636 гг. управлялись Нидерландской Вест-Индской компанией отдельно от североамериканской колонии.',[url,DUTCH_WIC]),entity,name,nameRu,memberOf:[]});
  }
  const spanish=saintMartinSpanish.periods.find(([s])=>s===source);
  if(spanish){assert.equal(spanish[1],sint);exclude(source,spanish[2],spanish[3],[sint],d('Spanish occupation of Saint Martin, 1633–1647.','Испанская оккупация Сен-Мартена в 1633–1647 гг.',saintMartinSpanish.sources));}
  const french=saintMartinFrench.periods.find(([s])=>s===source);
  if(french){assert.equal(french[1],sint);assert.ok(from<=french[2]&&to>=french[3]);exclude(source,french[2],french[3],[sint],d('French occupation of Saint Martin at year-end, 1672–1676.','Французская оккупация Сен-Мартена на конец года, 1672–1676 гг.',saintMartinFrench.sources));}
  const saintMartinOpen=spanish?[[from,spanish[2]-1],[spanish[3]+1,to]]:french?[[from,french[2]-1],[french[3]+1,to]]:[[from,to]];
  for(const [a,b] of saintMartinOpen)if(a<=b){
   for(const [lo,hi,name,nameRu] of [
    [1629,1630,'French settlement','французское поселение'],
    [1631,1632,'French and Dutch settlements','французские и нидерландские поселения'],
    [1648,1650,'Franco-Dutch partition','франко-нидерландский раздел'],
    [1651,1664,'Hospitaller and Dutch sectors','владения госпитальеров и Нидерландов'],
    [1665,1671,'Franco-Dutch partition','франко-нидерландский раздел'],
   ]){
    const start=Math.max(a,lo),end=Math.min(b,hi);if(start>end)continue;
    const decision={...d('School-scale island region: French settlement from 1629, Dutch settlement from 1631, partition under Concordia in 1648; the French sector was held by the Order of Malta in 1651–1664 before its return to the French West India Company in 1665. The coastline is generalized; internal borders are not shown and this is not one state.','Школьная генерализация: французское поселение с 1629 г., нидерландское с 1631 г., раздел по договору Конкордия в 1648 г.; французский сектор в 1651–1664 гг. находился у Мальтийского ордена, в 1665 г. возвращён французской Вест-Индской компании. Контур острова обобщённый, внутренние границы не показаны, это не единое государство.',[SAINT_MARTIN_PARTITION,'https://www.rulers.org/hist/sainm.htm','https://www.diplomatie.gouv.fr/en/information-by-country/netherlands/france-and-the-netherlands',independentIslands.source.url]),entity:'saint-martin-generalized-region',name:'Saint Martin (regional: '+name+')',nameRu:'Сен-Мартен ('+name+', обобщённо)'};
    exclude(source,start,end,[sint],decision);
    const raw=rawParts(f)[sint];restorations.push({source,part:sint,from:start,to:end,hash:componentHash(raw),decision,geometry:{type:'MultiPolygon',coordinates:saintMartinSpanish.coastline},outline:{type:'MultiPolygon',coordinates:[raw]},partitionKind:'documented-island'});
   }
  }
  if(tob>=0){const dutchTobago=tobagoDutch.periods.find(([s])=>s===source);
   if(dutchTobago){assert.equal(dutchTobago[1],tob);exclude(source,dutchTobago[2],dutchTobago[3],[tob],d('Dutch colonial administration of Tobago after the Courland surrender.','Нидерландская колониальная администрация Тобаго после капитуляции курляндцев.',tobagoDutch.sources));}
   for(const [a,b] of dutchTobago?[[from,dutchTobago[2]-1],[dutchTobago[3]+1,to]]:[[from,to]])if(a<=b){
    for(const [lo,hi,name,nameRu] of [[1629,1635,'Dutch settlements and indigenous communities','нидерландские поселения и местные общины'],[1665,1669,'competing colonial claims and local communities','соперничающие колониальные притязания и местные общины']]){
     const start=Math.max(a,lo),end=Math.min(b,hi);if(start>end)continue;
     const decision={...d('School-scale regional outline. The Dutch established New Walcheren in 1628; the first colony ended in 1636. Indigenous communities remained active. In the 1660s Dutch, Courlander, English and French claims and occupation shifted; the sources differ on some transition dates. This island outline is not a claim of uniform control; internal borders are not shown.','Школьная региональная генерализация: в 1628 г. нидерландцы основали Новую Валхерен, первое поселение прекратило существование в 1636 г.; коренные общины сохранялись. В 1660-х менялись нидерландские, курляндские, английские и французские притязания и фактический контроль; некоторые даты перехода спорны. Контур острова не означает единой власти, внутренние границы не показаны.',[TOBAGO_HISTORY,'https://nationaltrust.tt/about-us/tt-history-timeline/','https://doi.org/10.4000/etudescaribeennes.1032','https://www.academia.edu/67334437/Amerindian_European_encounters_on_and_around_Tobago_1498_ca_1810_',independentIslands.source.url]),entity:'tobago-generalized-region',name:'Tobago (regional: '+name+')',nameRu:'Тобаго ('+nameRu+', обобщённо)'};
     exclude(source,start,end,[tob],decision);
     const raw=rawParts(f)[tob];restorations.push({source,part:tob,from:start,to:end,hash:componentHash(raw),decision,geometry:{type:'MultiPolygon',coordinates:tobagoDutch.coastline},outline:{type:'MultiPolygon',coordinates:[raw]},partitionKind:'documented-island'});
    }
   }
  }
 }
 const occupation=d('The metropolitan Netherlands was occupied by German forces in May 1940. Its government remained in exile; the colonial overlay must not duplicate the German occupation polygon.','Метрополия Нидерландов оккупирована немецкими войсками в мае 1940 г. Правительство оставалось в изгнании; колониальный слой не должен дублировать контур немецкой оккупации.',[DUTCH_1940]);
 exclude(12755,1940,1940,[17],occupation);
 const reunion={...d('Bourbon was handed back to France on 6 April 1815. It was a separate colonial administration, not one of the five French Indian settlements.','Остров Бурбон возвращён Франции 6 апреля 1815 г.; это отдельная колониальная администрация, а не один из пяти французских анклавов Индии.',[REUNION_RESTITUTION,REUNION_HISTORY]),entity:'ile-bourbon',name:'Île Bourbon (French colony)',nameRu:'Остров Бурбон (французская колония)',memberOf:[]};
 restore(10975,48,1815,1819,reunion);exclude(10959,1815,1819,[99],reunion);exclude(10953,1815,1819,[106],reunion);
 for(const source of [11071,11329,11407]){const f=features[source];restore(source,0,f.properties.FromYear,f.properties.ToYear,reunion);}
 const restitution=d('The five settlements were returned in December 1816–April 1817. The dated source presents French territory and parts of the British outline over the same land; remove the overlap from British control without claiming cadastral precision.','Пять поселений возвращены в декабре 1816 — апреле 1817 гг. Датированные контуры французской и британской территорий частично перекрываются; перекрытие исключено из британской заливки. Кадастровая точность границы не заявляется.',[INDIA_RESTITUTION,INDIA_OCCUPATION]);
 for(const [source,parts] of [[11071,[5,6,7,8,9]],[11329,[5,7,8,9,10]],[11407,[1,2,3,4,5]]]){
  const f=features[source];for(const [target,g] of features.entries()){
   if(!['British Empire','(British Empire)'].includes(g.properties.Name))continue;
   const from=Math.max(f.properties.FromYear,g.properties.FromYear),to=Math.min(f.properties.ToYear,g.properties.ToYear);if(from>to)continue;
   for(const part of parts){const polygon=rawParts(f)[part];if(polygonClipping.intersection(rawParts(g),polygon).length)subtractions.push({target,source,part,from,to,decision:restitution});}
  }
 }
 // All five Indian enclaves in the later source are repeatedly attached to
 // metropolitan France, New Caledonia, and then French Indochina. Match the
 // pinned footprints, not a loose geographic name or a modern border.
 const indiaArchive='https://rdf.archives-nationales.culture.gouv.fr/garance/entities/agent/FRAN_RI_013-d3m0bo6nd5i-1kc429fvh2r1t/?lang=en';
 const india1940='https://www.cheminsdememoire.gouv.fr/de/node/7707';
 const indiaTransfer='https://statistics.py.gov.in/sites/default/files/ii-iv-freedom-movement.pdf';
 const indiaCession='https://www.py.gov.in/sites/default/files/lawvol1.pdf';
 const lateIndia={...d('The five French establishments in India were a separate administration; their source footprints are generalized, not surveyed boundaries. They rallied to Free France in September 1940. Chandernagore passed to Indian administration on 2 May 1950; the remaining four on 1 November 1954.','Пять французских поселений в Индии составляли отдельную администрацию; исходные контуры генерализованы, а не кадастровые границы. В сентябре 1940 г. они присоединились к Свободной Франции. Чандернагор перешёл под управление Индии 2 мая 1950 г., остальные четыре — 1 ноября 1954 г.',[indiaArchive,india1940,indiaTransfer,indiaCession]),name:'French India',nameRu:'Французская Индия',entity:'french-india',identitySource:11407};
 const ceded={...lateIndia,allowSourceOverlap:true,group:'Индия — передача поселений'};
 const indianCells=rawParts(features[11464]).slice(7);assert.equal(indianCells.length,5);
 const indianHashes=indianCells.map(componentHash),chandernagoreHashes=[indianHashes[4],componentHash(rawParts(features[11657])[5])];indianHashes.push(chandernagoreHashes[1]);
 const isIndian=p=>indianHashes.includes(componentHash(p));
 const caveat=' The inherited outline has cartographic generalization; no new surveyed boundary is implied.';
 const reunionDecision={...d('Réunion was a separate French colony, not New Caledonia or Indochina; it rallied to Free France on 28 November 1942 and became an overseas department on 19 March 1946.'+caveat,'Реюньон — отдельная французская колония, не часть Новой Каледонии или Индокитая; присоединился к Свободной Франции 28 ноября 1942 г., стал заморским департаментом 19 марта 1946 г. Береговой контур генерализован.',[REUNION_HISTORY,'https://www.departement974.fr/actualite/19-mars-1793-19-mars-1946-dun-19-mars-lautre-reunion-change-de-nom-de-statut-2023','https://www.cheminsdememoire.gouv.fr/fr/1942-11-28-la-reunion-se-rallie-la-france-libre']),entity:'ile-bourbon',name:'Réunion (French colony)',nameRu:'Реюньон (французская колония)'};
 const ncDecision={...d('New Caledonia administered separately from French Indochina. The archipelago joined Free France in September 1940 and became an overseas territory in 1946.'+caveat,'Новая Каледония управлялась отдельно от Французского Индокитая. В сентябре 1940 г. присоединилась к Свободной Франции, с 1946 г. — заморская территория. Береговые контуры генерализованы.',['https://service-public.nc/article/repartition-des-competences-en-nouvelle-caledonie','https://www.cheminsdememoire.gouv.fr/fr/la-nouvelle-caledonie-dans-les-deux-guerres-mondiales']),entity:'new-caledonia',identitySource:11576,identitySourceName:'New Caledonia',name:'New Caledonia',nameRu:'Новая Каледония (французская колония)'};
 const kerguelenDecision={...d('French sovereignty over Kerguelen was reaffirmed in 1893. Administration was attached to Madagascar in 1924 and the islands became a district of the French Southern and Antarctic Lands on 6 August 1955. They were never part of Indochina.'+caveat,'Франция подтвердила суверенитет над Кергеленом в 1893 г.; в 1924 г. архипелаг административно присоединён к Мадагаскару, 6 августа 1955 г. стал округом Французских Южных и Антарктических территорий. К Индокитаю не относился. Береговой контур генерализован.',['https://taaf.fr/actualite/crozet-et-kerguelen-250-ans-dhistoire-et-de-decouvertes/','https://taaf.fr/actualite/2-janvier-1893-une-date-historique-pour-kerguelen/','https://www.cheminsdememoire.gouv.fr/fr/revue/80-ans-apres-1942']),entity:'kerguelen',name:'Kerguelen (French possession)',nameRu:'Кергелен (французское владение)'};
 const isReunion=p=>componentHash(p)===componentHash(rawParts(features[11464])[6]);
 const ncHashes=[0,1,3].map(part=>componentHash(rawParts(features[11576])[part]));
 const isNC=p=>ncHashes.includes(componentHash(p));
 const loyalty=d('French military assertion of authority in the Loyalty Islands began on Lifou in 1864 and reached Maré in 1865. The 1853 declaration over New Caledonia and its dependencies did not establish effective control of these islands; local chiefly jurisdictions and exact borders remain unknown.','Установление французской власти на островах Луайоте началось с военной экспедиции на Лифу в 1864 г. и распространилось на Маре в 1865 г. Декларация 1853 г. о Новой Каледонии и её зависимостях не означает фактического контроля над этими островами; точное деление местных вождеств не установлено.',['https://www.unc.nc/wp-content/uploads/2021/11/Understanding-New-Caledonia-Web.pdf','https://www.persee.fr/doc/outre_0300-9513_1998_num_85_319_3652_t1_0174_0000_1','https://www.legifrance.gouv.fr/jorf/id/JORFTEXT000000555817']);
 const loyaltyDate=new Map([[ncHashes[0],1865],[ncHashes[2],1864]]);
 const mareDecision=d(
  'Reconstructed local chiefly areas on Maré from John Jones’s April 1858 map as reproduced by K. R. Howe. The shoreline is generalized. The internal lines are approximate and are used only for 1856–1859, before the documented expansion of the Si Gwahma in 1860. These areas represent local authority and relationships, with no assertion of independent modern-style states.',
  'Вождества и области Маре реконструированы по карте Джона Джонса от апреля 1858 г., опубликованной К. Р. Хау. Береговой контур генерализован, внутренние линии приблизительны. Они показаны за 1856–1859 гг., до расширения владений Си Гвахма в 1860 г. Области обозначают местную власть и связи вождеств.',
  [mareReconstruction.source,mareReconstruction.historicalStudy,independentIslands.source.url]);
 const mareOutline={type:'MultiPolygon',coordinates:[mareReconstruction.coast.geometry.coordinates]};
 const lifouDecision=d(
  'Approximate reconstruction of Lifou’s three local chiefly districts. Period evidence establishes Wetr, Gaica and Lösi; Anna Paini (p. 89) documents approximate continuity between earlier chiefly territories and later districts, but not identical borders. ANU CartoGIS district lines are georeferenced and extended to a generalized Natural Earth shoreline; the extension at Wé is schematic. These are local jurisdictions, not surveyed state frontiers or proof of French effective control before 1864.',
  'Приблизительная реконструкция трёх местных вождеств Лифу: Ветр, Гаика и Лёси. Источники эпохи подтверждают их существование; Анна Паини (с. 89) подтверждает приблизительное соответствие прежних владений позднейшим округам, но не тождество границ. Линии карты ANU геопривязаны и продлены до генерализованной береговой линии Natural Earth; продолжение у Ве условное. Показана местная власть, а не точное межевание или фактическое французское управление до 1864 г.',
  [lifouReconstruction.historicalStudy,lifouReconstruction.periodStudy,lifouReconstruction.source,'https://www.persee.fr/doc/jso_0300-953x_1994_num_98_1_1928_t1_0119_0000_1',independentIslands.source.url]);
 const lifouOutline={type:'MultiPolygon',coordinates:[lifouReconstruction.coast.geometry.coordinates]};
 let mareYears=0,lifouYears=0;
 const kerguelenHashes=[12107,12155].map(i=>componentHash(rawParts(features[i])[0]));
 const restoreGroup=(source,parts,from,to,decision)=>{
  exclude(source,from,to,parts,decision);const coordinates=parts.map(part=>rawParts(features[source])[part]);
  restorations.push({source,part:parts[0],parts,from,to,hash:sha256(JSON.stringify(coordinates)),group:'Разделение французских владений',decision,geometry:{type:'MultiPolygon',coordinates}});
 };
 const frenchGroups=features.flatMap((f,index)=>/^\((French Second Republic|Second French Empire|French Third Republic|Vichy France|French Fourth Republic)\)$/.test(f.properties.Name)&&f.properties.FromYear>=1848&&f.properties.ToYear<=1957?[index]:[]);
 const links=(source,parts,from,to,decision,freeFrom)=>{
  // Retain the imperial outline only for the actual allegiance. The 1944
  // Africa-only source overlay is intentionally not expanded to a full empire.
  for(const target of frenchGroups){const f=features[target];const start=Math.max(from,f.properties.FromYear),end=Math.min(to,f.properties.ToYear);if(start>end)continue;
   const hashes=parts.map(part=>componentHash(rawParts(features[source])[part]));
   const present=rawParts(f).flatMap((p,i)=>hashes.includes(componentHash(p))?[i]:[]);
   if(f.properties.Name==='(Vichy France)'&&start>=freeFrom){if(present.length)exclude(target,start,end,present,decision);continue;}
   if(start===1944)continue;
   const missing=parts.filter(part=>!present.some(i=>componentHash(rawParts(f)[i])===componentHash(rawParts(features[source])[part])));
   if(missing.length)addParts(source,target,start,end,missing,decision);
   groupLinks.push({target,from:start,to:end,name:decision.name,decision});
  }
 };
 // The next source series continues to aggregate the whole Comoro archipelago
 // under French Africa, then metropolitan France, from 1846 until independence.
 // Keep legal colonial status separate from actual island-level power.
 const comoroAdministration='https://mjp.univ-perp.fr/constit/km1896.htm',comoroModern='https://mjp.univ-perp.fr/constit/km.htm',comoroFrance='https://www.diplomatie.gouv.fr/fr/priorites-et-actions/grands-dossiers/la-strategie-de-la-france-dans-lindopacifique/l-espace-indopacifique-une-priorite-pour-la-france/l-union-des-comores-et-mayotte';
 const comoroDecision=(entity,name,nameRu,reason,reasonRu)=>({...d(reason,reasonRu,[comoroTreaties,comoroAdministration,comoroHistory,comoroModern,comoroFrance]),entity,name,nameRu});
 const comoroLocal=[null,comoroDecision('historical-moheli','Mohéli (local rulers)','Мохели (местные правители)','Separate local island authority before the French protectorate treaty of 26 April 1886; this is an island outline, not a surveyed dynastic frontier.','Местные правители Мохели до договора о протекторате 26 апреля 1886 г.; контур острова не устанавливает точные пределы власти отдельных династий.'),comoroDecision('historical-anjouan','Anjouan (sultanate)','Анжуан (султанат)','Separate sultanate before the French protectorate treaty of 21 April 1886; this is a generalized coastline.','Отдельный султанат до договора о французском протекторате 21 апреля 1886 г.; береговой контур генерализован.')];
 const mayotteColony=comoroDecision('historical-mayotte','Mayotte (French colony)','Майотта (французская колония)','France formally took possession in June 1843; Mayotte remained a colony distinct from the neighboring protectorates until the 1912 reorganization.','Франция официально вступила во владение в июне 1843 г.; Майотта оставалась колонией, отличной от соседних протекторатов, до реорганизации 1912 г.');
 const protectorates=[mayotteColony,...[[1,'historical-moheli','Mohéli','Мохели','26 April','26 апреля'],[2,'historical-anjouan','Anjouan','Анжуан','21 April','21 апреля'],[3,'historical-ngazidja','Grande Comore','Нгазиджа','6 January','6 января']].map(([,entity,name,ru,date,dateRu])=>comoroDecision(entity,`${name} (French protectorate)`,`${ru} (французский протекторат)`,`The initial protectorate treaty was signed on ${date} 1886, with later complementary agreements and reorganizations; formal protectorate status, not uniform effective control.`,`Первоначальный договор о протекторате подписан ${dateRu} 1886 г.; последовали дополнительные соглашения и административные изменения. Показан юридический статус, не единообразный фактический контроль.`))];
 // Decree of 9 April 1908 attached Mayotte and its dependent protectorates to
// the Governor-General of Madagascar, but the other three islands retained
// their *protectorate* status until the annexation law of 25 July 1912.
// The 1908 change was administrative, not a new sovereignty border.
const comoroUnderMadagascar=protectorates.map((d,i)=>({
 ...d,
 name:['Mayotte (French colony, Madagascar administration)',
       'Mohéli (French protectorate, Madagascar administration)',
       'Anjouan (French protectorate, Madagascar administration)',
       'Grande Comore (French protectorate, Madagascar administration)'][i],
 nameRu:['Майотта (французская колония; управление через Мадагаскар)',
         'Мохели (французский протекторат; управление через Мадагаскар)',
         'Анжуан (французский протекторат; управление через Мадагаскар)',
         'Нгазиджа (французский протекторат; управление через Мадагаскар)'][i],
 reason:d.reason+' The decree of 9 April 1908 subordinated the colonial administration to the Madagascar Governor-General, without abolishing the three protectorates before 1912.',
 reasonRu:d.reasonRu+' По декрету от 9 апреля 1908 г. административное руководство островами перешло генерал-губернаторству Мадагаскара; статус трёх протекторатов сохранялся до закона от 25 июля 1912 г.',
 sources:[...new Set([...d.sources,comoroAdministration,'https://www.persee.fr/doc/outre_1631-0438_2005_num_92_348_4160'])]
}));
const comoroColony=comoroDecision('comoros-colonial','Comoros (Madagascar dependencies)','Коморы (зависимости Мадагаскара)','The 1908 decree attached Mayotte and the protectorates to Madagascar; the 25 July 1912 law annexed the three protectorates. During WWII the archipelago was affected by the British intervention and Free French transition. Colonial jurisdiction, not precise military control.','Декрет 1908 г. подчинил Майотту и протектораты Мадагаскару; закон от 25 июля 1912 г. превратил три протектората в колонии. Во Вторую мировую войну архипелаг затронули британская операция и переход к Свободной Франции. Показана колониальная юрисдикция, не точные пределы военного контроля.');
 const comoroTerritory=comoroDecision('comoros-colonial','Comoros (French overseas territory)','Коморы (заморская территория Франции)','The archipelago became a separate overseas territory under the 1946 law; internal autonomy followed in 1961.','В 1946 г. архипелаг стал самостоятельной заморской территорией Франции; в 1961 г. получил внутреннюю автономию.');
 const comoroAutonomous={...comoroTerritory,name:'Comoros (autonomous French overseas territory)',nameRu:'Коморы (автономная заморская территория Франции)'};
 const comoroRegional=territorialResolutions.componentRestorations[earlyComorosHashes[3]];
 const comoroOverlays=features.flatMap((f,target)=>f.properties.Components&&f.properties.ToYear>=1846&&f.properties.FromYear<=1974&&/French|France/.test(f.properties.Name)?[{target,f,parts:rawParts(f).flatMap((p,part)=>earlyComorosHashes.includes(componentHash(p))?[{part,hash:componentHash(p)}]:[])}]:[]).filter(x=>x.parts.length);
 let comoroReviewed=0,comoroGeneralized=0;
 for(const [source,f] of features.entries()){
  const {Name:name,FromYear:from,ToYear:to}=f.properties;if(to<1846||from>1974||!['French Africa','French Fifth Republic'].includes(name))continue;
  const parts=earlyComorosHashes.map(h=>rawParts(f).findIndex(p=>componentHash(p)===h));assert.ok(parts.every(i=>i>=0),`Comoro source ${source}`);
  const overlay=(selected,a,b,decision,local=false)=>{for(const {target,f,parts:overlayParts} of comoroOverlays){const start=Math.max(a,f.properties.FromYear),end=Math.min(b,f.properties.ToYear);if(start>end)continue;const matching=overlayParts.filter(p=>selected.some(i=>componentHash(rawParts(features[source])[i])===p.hash)).map(p=>p.part);if(!matching.length)continue;if(local||f.properties.Name==='(Vichy France)'&&start>=1942)exclude(target,start,end,matching,decision);else groupLinks.push({target,from:start,to:end,name:decision.name,decision});}};
  const first=Math.max(from,1846),last=Math.min(to,1974);
  for(const [a,b,mode] of [[first,Math.min(last,1885),'local'],[Math.max(first,1886),Math.min(last,1907),'protectorate'],[Math.max(first,1908),Math.min(last,1911),'madagascar-protectorate'],[Math.max(first,1912),Math.min(last,1945),'colony'],[Math.max(first,1946),Math.min(last,1960),'territory'],[Math.max(first,1961),last,'autonomy']])if(a<=b){
   if(mode==='local'){
    for(let i=0;i<3;i++){const decision=i===0?mayotteColony:comoroLocal[i];restoreGroup(source,[parts[i]],a,b,decision);overlay([parts[i]],a,b,decision,i!==0);comoroReviewed+=b-a+1;}
    restoreGroup(source,[parts[3]],a,b,comoroRegional);overlay([parts[3]],a,b,comoroRegional,true);comoroGeneralized+=b-a+1;
   }else if(mode==='protectorate'||mode==='madagascar-protectorate'){
    const decisions=mode==='protectorate'?protectorates:comoroUnderMadagascar;
    for(let i=0;i<4;i++){restoreGroup(source,[parts[i]],a,b,decisions[i]);overlay([parts[i]],a,b,decisions[i]);comoroReviewed+=b-a+1;}
   }else{
    const decision=mode==='colony'?comoroColony:mode==='territory'?comoroTerritory:comoroAutonomous;
    restoreGroup(source,parts,a,b,decision);overlay(parts,a,b,decision);comoroReviewed+=4*(b-a+1);
   }
  }
 }
 assert.equal(comoroReviewed,476);assert.equal(comoroGeneralized,40);
 let indianYears=0,reunionYears=0,ncYears=0,kerguelenYears=0,loyaltyYears=0;
 for(const [source,f] of features.entries()){
  const {Name:name,FromYear:from,ToYear:to}=f.properties;
  if(from<1848||to>1957||!['French Second Republic','Second French Empire','New Caledonia','French Indochina'].includes(name))continue;
  const parts=rawParts(f),indiaParts=parts.flatMap((p,i)=>isIndian(p)?[i]:[]),reunionParts=parts.flatMap((p,i)=>isReunion(p)?[i]:[]),ncParts=parts.flatMap((p,i)=>isNC(p)?[i]:[]),kerguelenParts=parts.flatMap((p,i)=>kerguelenHashes.includes(componentHash(p))?[i]:[]);
  if(indiaParts.length){assert.equal(indiaParts.length,5);indianYears+=indiaParts.length*(to-from+1);exclude(source,from,to,indiaParts,lateIndia);
   for(const [a,b] of [[from,Math.min(to,1949)],[Math.max(from,1950),Math.min(to,1953)]])if(a<=b){
    const selected=indiaParts.filter(i=>a<1950||!chandernagoreHashes.includes(componentHash(parts[i])));
    restoreGroup(source,selected,a,b,lateIndia);links(source,selected,a,b,lateIndia,1940);
    for(const [target,g] of features.entries()){
     if(!['British Empire','(British Empire)','British Raj','Republic of India'].includes(g.properties.Name))continue;
     const start=Math.max(a,g.properties.FromYear),end=Math.min(b,g.properties.ToYear);if(start>end)continue;
     for(const part of selected)if(polygonClipping.intersection(rawParts(g),parts[part]).length)subtractions.push({target,source,part,from:start,to:end,decision:lateIndia});
    }
   }
   for(const [a,b,selected] of [[Math.max(from,1950),Math.min(to,1953),indiaParts.filter(i=>chandernagoreHashes.includes(componentHash(parts[i])) )],[Math.max(from,1954),to,indiaParts]])if(a<=b){
    for(const target of frenchGroups){const g=features[target],start=Math.max(a,g.properties.FromYear),end=Math.min(b,g.properties.ToYear);if(start>end)continue;
     const remove=rawParts(g).flatMap((p,i)=>selected.some(part=>componentHash(parts[part])===componentHash(p))?[i]:[]);if(remove.length)exclude(target,start,end,remove,lateIndia);
    }
    for(const [target,g] of features.entries())if(g.properties.Name==='Republic of India'){
     const start=Math.max(a,g.properties.FromYear),end=Math.min(b,g.properties.ToYear);if(start>end)continue;
     for(const part of selected)if(polygonClipping.difference(parts[part],rawParts(g)).length)addParts(source,target,start,end,[part],ceded);
    }
   }
  }
  if(reunionParts.length){assert.equal(reunionParts.length,1);reunionYears+=to-from+1;
   for(const [a,b,decision] of [[from,Math.min(to,1945),reunionDecision],[Math.max(from,1946),to,{...reunionDecision,name:'Réunion (French overseas department)',nameRu:'Реюньон (заморский департамент Франции)'}]])if(a<=b){restoreGroup(source,reunionParts,a,b,decision);links(source,reunionParts,a,b,decision,1942);}
  }
  if(ncParts.length&&['New Caledonia','French Indochina'].includes(name)){
   for(const part of ncParts){
    const hash=componentHash(parts[part]),start=loyaltyDate.get(hash);
    if(!start||from>=start)continue;
    const end=Math.min(to,start-1);
    loyaltyYears+=end-from+1;
    const mare=hash===ncHashes[0],lifou=hash===ncHashes[2],reviewedTo=mare?Math.min(end,1859):lifou?end:from-1;
    if(from<=reviewedTo){
     if(lifou){
      assert.ok(lifouReconstruction.sourceRoutes.some(([i,p,a,b])=>i===source&&p===part&&a===from&&b===reviewedTo));
      assert.equal(hash,componentHash(lifouReconstruction.sourcePolygon));
      exclude(source,from,reviewedTo,[part],lifouDecision);
      for(const area of lifouReconstruction.areas)restorations.push({
       source,part,from,to:reviewedTo,hash,outline:lifouOutline,
       geometry:{type:'MultiPolygon',coordinates:[area.geometry.coordinates]},
       decision:{...lifouDecision,entity:`lifou-${area.id}`,name:`Lifou — ${area.name}`,nameRu:`Лифу — ${area.nameRu}`},
      });
      lifouYears+=reviewedTo-from+1;
     }else{
      assert.ok(source===11576||source===11657);
      exclude(source,from,reviewedTo,[part],mareDecision);
      for(const area of mareReconstruction.areas)restorations.push({
       source,part,from,to:reviewedTo,hash,outline:mareOutline,
       geometry:{type:'MultiPolygon',coordinates:[area.geometry.coordinates]},
       decision:{...mareDecision,entity:`mare-${area.id}`,name:`Maré — ${area.name}`,nameRu:`Маре — ${area.nameRu}`},
      });
      mareYears+=reviewedTo-from+1;
     }
    }
    if(reviewedTo<end){
     if(mare){
      const decision={...d('School-scale regional reconstruction of Maré in 1860–1864. Local chiefdoms persisted amid missionary rivalries; Naisseline claimed kingship in the early 1860s, but this does not establish his uniform authority. Effective French military assertion on Maré followed in 1865. The generalized coastline is not a single state; internal borders are not shown.', 'Школьная региональная реконструкция Маре в 1860–1864 гг.: местные вождества сохранялись при соперничестве миссий; в начале 1860-х Наисселин провозгласил себя королём, но это не доказывает единой власти на острове. Французская военная экспедиция на Маре последовала в 1865 г. Обобщённый береговой контур не означает единое государство, внутренние границы не показаны.',[...loyalty.sources,'https://www.persee.fr/doc/outre_0300-9513_1982_num_69_256_2386_t1_0282_0000_5?pageId=T1_283',independentIslands.source.url]),entity:'mare-generalized-region',name:'Maré (local chiefdoms; generalized region)',nameRu:'Маре (местные вождества, обобщённо)'};
      exclude(source,reviewedTo+1,end,[part],decision);
      restorations.push({source,part,from:reviewedTo+1,to:end,hash,decision,geometry:mareOutline,outline:mareOutline});
     }else uncertain(source,part,reviewedTo+1,end,'Луайоте — местные вождества',loyalty.reason,loyalty.reasonRu,loyalty.sources);
    }
    for(const target of frenchGroups){const g=features[target],a=Math.max(from,g.properties.FromYear),b=Math.min(end,g.properties.ToYear);if(a>b)continue;const remove=rawParts(g).flatMap((p,i)=>componentHash(p)===componentHash(parts[part])?[i]:[]);if(remove.length)exclude(target,a,b,remove,loyalty);}
   }
   if(name==='French Indochina'){assert.equal(ncParts.length,3);ncYears+=3*(to-from+1);
    for(const [a,b,decision] of [[from,Math.min(to,1863),ncDecision],[Math.max(from,1864),Math.min(to,1864),ncDecision],[Math.max(from,1865),Math.min(to,1945),{...ncDecision,reason:ncDecision.reason+' '+loyalty.reason,reasonRu:ncDecision.reasonRu+' После установления колониального управления границы местных вождеств и фактический охват власти не показаны.',sources:[...ncDecision.sources,...loyalty.sources]}],[Math.max(from,1946),to,{...ncDecision,nameRu:'Новая Каледония (заморская территория Франции)'}]])if(a<=b){const selected=ncParts.filter(part=>(loyaltyDate.get(componentHash(parts[part]))??0)<=a);restoreGroup(source,selected,a,b,decision);links(source,selected,a,b,decision,1940);}
   }
  }
  if(name==='French Indochina'&&kerguelenParts.length){assert.equal(kerguelenParts.length,1);kerguelenYears+=to-from+1;
   for(const [a,b,decision] of [[from,Math.min(to,1923),kerguelenDecision],[Math.max(from,1924),Math.min(to,1954),{...kerguelenDecision,name:'Kerguelen (dependency of French Madagascar)',nameRu:'Кергелен (владение Франции, под управлением Мадагаскара)'}],[Math.max(from,1955),to,{...kerguelenDecision,name:'Kerguelen (French Southern and Antarctic Lands)',nameRu:'Кергелен (Французские Южные и Антарктические территории)'}]])if(a<=b){restoreGroup(source,kerguelenParts,a,b,decision);links(source,kerguelenParts,a,b,decision,1942);}
  }
 }
 assert.equal(indianYears,540);assert.equal(reunionYears,110);assert.equal(ncYears,294);assert.equal(kerguelenYears,63);assert.equal(loyaltyYears,17);assert.equal(mareYears,4);assert.equal(lifouYears,8);
 // All nine treaty-port concessions are misrepresented by oversized source
 // cells. They were municipal administrations on the Hai River, not broad
 // sovereign territories. Preserve original footprints as provenance; repair
 // the underlying regional control only in independently documented years.
 const tianjin=d('The nine Tianjin concessions were confined to an urban area along the Hai River. The oversized source footprints are not surveyed concession boundaries. For the world map, use the documented surrounding regional authority; the concessions themselves require a separate municipal-scale layer.','Девять концессий Тяньцзиня располагались в городской зоне вдоль Хайхэ, а не на десятках километров вокруг города. Исходные крупные ячейки не являются границами концессий. На мировой карте восстанавливается подтверждённая принадлежность окружающей территории; точные городские границы концессий требуют отдельного слоя.',['https://journals.open.tudelft.nl/iphs/article/download/2751/2962/','https://archivesdiplomatiques.diplomatie.gouv.fr/ark%3A/14366/tdp05kl67vqh','https://www.cambridge.org/core/journals/urban-history/article/multiimperial-dimensions-in-treatyport-tianjin-and-its-historiographical-significance/B0D546345E6077BF4C7AAD7872AC0399','https://history.state.gov/historicaldocuments/frus1928v02/d100','https://history.state.gov/historicaldocuments/frus1937v03/ch1subch3']);
 const tianjinTransfer={...tianjin,group:'Тяньцзинь — фон',allowSourceOverlap:true,sources:[...tianjin.sources,'https://history.state.gov/historicaldocuments/frus1902/d159','https://history.state.gov/historicaldocuments/frus1901China/d122']};
 const tianjinNames=new Set(['French Indochina','British Colonial Empire','United States of America','German Empire','Empire of Japan','Russian Empire','Kingdom of Belgium','Kingdom of Italy','Austria-Hungary']);
 const box=p=>{let x=180,y=90,X=-180,Y=-90;for(const [a,b] of p[0]){x=Math.min(x,a);y=Math.min(y,b);X=Math.max(X,a);Y=Math.max(Y,b);}return [x,y,X,Y];};
 const intersectsBox=(a,b)=>a[0]<b[2]&&a[1]<b[3]&&a[2]>b[0]&&a[3]>b[1];
 const tianjinLocal=features.flatMap((f,source)=>{
  const {Name:name,FromYear:from,ToYear:to}=f.properties;if(to<1860||from>1946||f.properties.Type!=='POLITY'||f.properties.Components)return [];
  return rawParts(f).flatMap((p,part)=>{const b=box(p);if(!intersectsBox(b,[116.5,38.5,118.3,40.2]))return [];
   const cell=tianjinNames.has(name)&&b[0]>116.5&&b[2]<118.3&&b[1]>38.5&&b[3]<40.2;
   // The southern Japanese wartime/garrison corridor is NOT a separate
   // Japanese sovereign territory. The 1901 Boxer Protocol (Article IX)
   // granted occupation of communication points, not cession to Japan.
   // Unlike the urban concession, this large shape is near Tanggu/Taku.
   // Exact spatial/date/identity guards prevent removing Japanese land elsewhere.
   if(cell&&name==='Empire of Japan'&&b[1]<39){
    assert.equal(f.properties.Wikidata,'Q188712','Tianjin southern Japanese source identity');
    assert.ok(from>=1900&&to<=1937&&b[0]>117.26&&b[0]<117.27&&
     b[1]>38.73&&b[1]<38.75&&b[2]>117.70&&b[2]<117.72&&
     b[3]>38.99&&b[3]<39,
     'New southern occupied source cell must match the pinned Taku/Tanggu corridor');
   }
   return [{source,part,from,to,name,p,b,cell}];});
 });
 const tianjinCells=tianjinLocal.filter(c=>c.cell);assert.equal(tianjinCells.length,135);
 const tianjinJapaneseSouthSourceIndices=new Set([12182,12260,12306,12371,12440,12522,12577,12617,12632,12649,12667,12678,12712,12777]);
 const southernJapaneseRows=tianjinCells.filter(c=>c.name==='Empire of Japan'&&c.b[1]<39);
 assert.deepEqual(southernJapaneseRows.map(c=>c.source),[...tianjinJapaneseSouthSourceIndices]);
 assert.equal(southernJapaneseRows.reduce((sum,c)=>sum+(c.to-c.from+1),0),38);
 for(const row of southernJapaneseRows)
  assert.ok(tianjinJapaneseSouthSourceIndices.has(row.source)&&row.from>=1900&&row.to<=1937,
   'Pinned false Japanese corridor source index/interval unexpectedly changed');
 const tianjinHashes=new Set(tianjinCells.map(c=>componentHash(c.p)));
 assert.deepEqual(Object.fromEntries([...tianjinNames].map(n=>[n,tianjinCells.filter(c=>c.name===n).reduce((sum,c)=>sum+c.to-c.from+1,0)])),{'French Indochina':86,'British Colonial Empire':86,'United States of America':12,'German Empire':19,'Empire of Japan':78,'Russian Empire':34,'Kingdom of Belgium':36,'Kingdom of Italy':42,'Austria-Hungary':12});
 for(const c of tianjinCells)exclude(c.source,c.from,c.to,[c.part],tianjin);
 for(const [target,f] of features.entries())if(f.properties.Components&&f.properties.FromYear>=1860&&f.properties.ToYear<=1946){const parts=rawParts(f).flatMap((p,i)=>tianjinHashes.has(componentHash(p))?[i]:[]);if(parts.length)exclude(target,f.properties.FromYear,f.properties.ToYear,parts,tianjin);}
 // The dated sources distinguish occupation and municipal power from the
 // regional sovereign background. The raw 1945 ROC row has no Tianjin part;
 // transfer only former concession cells corroborated by the restored
 // regional row of 1946, and remove the same areas from the stale occupation.
 const transitionalTianjin=new Map([
  [1937,d(
   'Tianjin fell to Japanese troops on 30 July 1937. The regional fill represents Chinese sovereignty; the city marker records the change of military control within the year.',
   'Японские войска заняли Тяньцзинь 30 июля 1937 г. Подложка показывает китайский суверенитет; смена военного контроля в течение года указана в карточке города.',
   ['https://history.state.gov/historicaldocuments/frus1937v03/ch1subch3','https://ihl-databases.icrc.org/en/ihl-treaties/hague-conv-iv-1907/regulations-art-42'])],
  [1945,d(
   'Japanese forces formally surrendered at Tianjin on 6 October 1945. Chinese officials had returned by late October. The reviewed cells show the post-surrender regional attribution within the imported footprints; they do not establish exact military or municipal limits.',
   'Японские войска капитулировали в Тяньцзине 6 октября 1945 г. К концу октября в городе уже работали чиновники Китайской Республики. Исправление отражает послевоенную принадлежность в пределах исходных ячеек. Линии военного контроля и городские границы по ним не определяются.',
   ['https://history.state.gov/historicaldocuments/frus1945v07/d447','https://history.state.gov/historicaldocuments/frus1945v07/d1028','https://history.state.gov/historicaldocuments/frus1945v07/d99','https://treaties.un.org/doc/Publication/UNTS/Volume%2049/v49.pdf'])]
 ]);
 const postSurrenderTarget=12968,postSurrenderWitness=12979,staleOccupation=12956;
 const yearEndLocalCells1945=new Map([['12888/54',[[staleOccupation,33]]],['12910/13',[]],['12952/0',[]]]);
 for(const index of [postSurrenderTarget,postSurrenderWitness]){
  assert.equal(features[index].properties.Wikidata,'Q148');
  assert.equal(features[index].properties.Name,'Republic of China');
 }
 assert.equal(features[postSurrenderTarget].properties.FromYear,1945);
 assert.equal(features[postSurrenderWitness].properties.FromYear,1946);
 assert.equal(features[staleOccupation].properties.Name,'Empire of Japan');
 const italianLeaseWitness=tianjinCells.filter(c=>c.from<=1946&&c.to>=1946&&c.name==='Kingdom of Italy');
 assert.deepEqual(italianLeaseWitness.map(c=>[c.source,c.part]),[[13015,0]]);
 const restoredRegionalWitness=rawParts(features[postSurrenderWitness]).concat(italianLeaseWitness.map(c=>c.p));
 // Chronological rows frequently repeat identical outlines, including
 // competing national polygons. Keep the pair tests local to this build.
 const tianjinPolygonKeys=new WeakMap(),tianjinIntersections=new Map();
 const polygonKey=p=>{
  if(!tianjinPolygonKeys.has(p))tianjinPolygonKeys.set(p,sha256(JSON.stringify(p)));
  return tianjinPolygonKeys.get(p);
 };
 const tianjinIntersects=(a,b)=>{
  const key=`${polygonKey(a)}/${polygonKey(b)}`;
  if(!tianjinIntersections.has(key))tianjinIntersections.set(key,polygonClipping.intersection(a,b).length>0);
  return tianjinIntersections.get(key);
 };
 const openRanges=new Map(),transferRanges=new Map();let tianjinResolved=0,tianjinPending=0;
 for(let year=1860;year<=1946;year++){
  const local=tianjinLocal.filter(c=>c.from<=year&&year<=c.to),cells=local.filter(c=>c.cell),owner=tianjinReviewedSourceOwner(year),base=local.filter(c=>!c.cell&&c.name===owner);
  const targets=new Set(base.map(c=>c.source));
  if(owner)assert.equal(targets.size,year===1945?0:1,`Tianjin regional owner ${year}`);
  // Protect against attributing the city to an identically named later row.
  if(year>=1900&&year<=1902||year===1916||year>=1917&&year<=1927||year>=1936&&year<=1937){
   const expected=year<=1902?'Q8733':year===1916?'Q175379':year<=1927?'Q31113':'Q148';
   assert.equal(features[base[0].source].properties.Wikidata,expected,
    `Incorrect dated Chinese source identity in Tianjin ${year}`);
  }
  const target=year===1945?postSurrenderTarget:base[0]?.source;
  let covered=base.map(c=>c.p);
  const transition=transitionalTianjin.get(year);
  const decision=transition?{...tianjinTransfer,...transition,sources:[...transition.sources,...tianjinTransfer.sources]}:tianjinTransfer;
  for(const c of cells){
   const reviewed1945=year===1945?yearEndLocalCells1945.get(`${c.source}/${c.part}`):undefined;
   const competitors=local.filter(o=>!o.cell&&o.name!==owner&&intersectsBox(c.b,o.b)&&tianjinIntersects(c.p,o.p));
   if(reviewed1945){
    assert.deepEqual(competitors.map(o=>[o.source,o.part]),reviewed1945);
    // Italy's unexpired lease was not sovereign territory. The 1946 source
    // cuts out part of it too, already restored by the ordinary 1946 rule.
    const witness=c.name==='Kingdom of Italy'?restoredRegionalWitness:rawParts(features[postSurrenderWitness]);
    assert.equal(polygonClipping.difference(c.p,...witness).length,0);
    if(competitors.length)subtractions.push({target:staleOccupation,source:c.source,part:c.part,from:year,to:year,decision});
   }
   if(!owner||!reviewed1945&&(competitors.length||year===1945)){
    tianjinPending++;const key=`${c.source}/${c.part}`,range=openRanges.get(key);
    if(range&&range.to===year-1)range.to=year;
    else{const issue={source:c.source,part:c.part,from:year,to:year,hash:componentHash(c.p),group:'Тяньцзинь — концессия',reason:`${tianjin.reasonRu} В этой редакции принадлежность исходной ячейки требует проверки переходного периода, конкурирующего контура или региональной власти.`,counterpartName:'Китай / иностранные концессии',evidence:tianjin.sources[0],sources:tianjin.sources,geometry:{type:'Polygon',coordinates:c.p}};openRanges.set(key,issue);pending.push(issue);}
    continue;
   }
   tianjinResolved++;
   if(!polygonClipping.difference(c.p,...covered).length)continue;
   const key=`${c.source}/${c.part}/${target}`,range=transferRanges.get(key);
   if(range&&range.to===year-1)range.to=year;
   else{const entry={source:c.source,part:c.part,target,from:year,to:year,decision};transferRanges.set(key,entry);transfers.push(entry);}
   covered=polygonClipping.union(...covered,c.p);
  }
 }
 // Reviewed source components: 1900–02 (3×6), 1916 (9), 1917–27 (11×5), 1936 (4);\n // plus 38 Japanese southern source-years 1900–37, and 5 previously competing\n // German source cells 1900–04 after the false southern Japanese overlap is excluded.
 // The five 1937 and three 1945 cells now have a scoped regional attribution.
 assert.equal(tianjinResolved,405);assert.equal(tianjinPending,0);
 // The 1859 conquest of Saigon must not be confused with the later cession
 // of Cochinchina; this source has already painted most of the Mekong delta.
 const saigon=d('The French campaign began in 1858 and seized Saigon in 1859. The treaty of 5 June 1862 ceded the three eastern provinces and Poulo Condor; the three western provinces were annexed in June 1867, recognized by treaty in 1874. The identical source extent for 1859–1867 cannot substantiate French control of all these mainland areas before 1867.','Французская кампания началась в 1858 г., Сайгон был захвачен в 1859 г. По договору от 5 июня 1862 г. переданы три восточные провинции и Пуло-Кондор; три западные провинции аннексированы в июне 1867 г., уступка признана договором 1874 г. Одинаковый исходный контур 1859–1867 гг. не подтверждает контроль Франции над всей областью до 1867 г.',['https://mjp.univ-perp.fr/constit/vn1862.htm','https://archives-nationales-outre-mer.culture.gouv.fr/faire-une-recherche/indochine','https://www.musee-armee.fr/ExpoIndochine/pdf/MA_ExpoIndochine_Livretvisite.pdf']);
 const cochinchinaSovereignty={...d(
  'Before the 5 June 1862 treaty, the six provinces of Lower Cochinchina remained under Nguyễn sovereignty. French occupation of Saigon and other towns and challenges to Nguyễn control in the west are distinct from a cession. The same-year generalized source footprint bounds this attribution; it does not map the front or the surveyed frontier.',
  'До договора 5 июня 1862 г. шесть провинций Нижней Кохинхины юридически оставались за двором Нгуен. Захват французами Сайгона и других городов, а также оспаривание власти Нгуен на западе не означали уступки территории. Использован генерализованный контур исходника за тот же год; он не задаёт фронт или точную межгосударственную границу.',
  [saigon.sources[0],'https://www.dur.ac.uk/media/durham-university/research-/research-centres/ibru-centre-for-borders-research/maps-and-databases/publications-database/Boundary--Territory-Briefings-%28Vol.-2-no.-6%29.pdf','https://www2.gwu.edu/~sigur/assets/docs/publications/journals/McHale_2013_Ethnic%20Violence.pdf']),
  group:'Кохинхина — региональный суверенитет',allowSourceOverlap:true};
 const nguyen=11654;
 assert.equal(features[nguyen].properties.Name,'Nguyễn dynasty');
 assert.equal(features[nguyen].properties.Wikidata,'Q6500483');
 assert.equal(features[nguyen].properties.FromYear,1859);
 for(const [source,from,to] of [[11657,1859,1859],[11671,1860,1861]]){
  exclude(source,from,to,[9],cochinchinaSovereignty);
  addParts(source,nguyen,from,to,[9],cochinchinaSovereignty);
 }
 // The isolated highland cell is not part of the delta cession footprint.
 // The old annual package with the pinned source hash retains the original
 // quadrilateral near 107.58 E, 12.40 N. Its 1858 source partition was
 // 87.46% Nguyen / 12.54% Khmer (planar GEOS). That is not independent
 // historical evidence of a boundary. Keep both claims distinct from local
 // village authority and leave all eight component-years unresolved.
 const highlandCell=d(
  'This isolated inland cell lies in the Central Highlands, not in the Saigon delta. Mouhot described near-independent highland village communities and tributary relations with neighboring courts in 1859. Regional studies distinguish local authority and fluid claims from later French administration. Neither the 1862 cession nor the imported 1858 partition establishes the exact extent of authority here.',
  'Отдельная ячейка лежит на Центральном нагорье, вне дельты Сайгона. Муо описал в 1859 г. почти самостоятельные общины нагорья и даннические отношения с соседними дворами. Региональные исследования отличают местную власть и подвижные притязания от поздней французской администрации. Ни уступка 1862 г., ни исходное деление 1858 г. не устанавливают здесь точную территорию власти.',
  ['https://www.gutenberg.org/files/46559/46559-h/46559-h.htm','https://www.hrw.org/reports/2002/vietnam/viet0402-03.htm','https://old.daknong.gov.vn/lich-su-hinh-thanh1','https://dur.ac.uk/research/institutes-and-centres/ibru-borders-research/maps-and-publications/publications/publications-catalogue/the-land-boundaries-of-indochina-cambodia-laos-and-vietnam.php',...saigon.sources]);
 const originalHighlandCell=rawParts(features[11657])[10];
 assert.deepEqual(originalHighlandCell,[[[107.62020874023438,12.436016082763672],[107.61304473876953,12.37172794342041],[107.5397720336914,12.37172794342041],[107.54692840576172,12.436016082763672],[107.62020874023438,12.436016082763672]]]);
 uncertain(11657,10,1859,1859,'Кохинхина — кампания 1859 года',highlandCell.reason,highlandCell.reasonRu,highlandCell.sources);
 for(const part of [9,10]){
  const hash=componentHash(rawParts(features[11657])[part]);assert.equal(componentHash(rawParts(features[11671])[part]),hash);
  const cellDecision=part===10?highlandCell:saigon;
  uncertain(11671,part,part===9?1862:1860,1866,'Кохинхина — поэтапная уступка',cellDecision.reason,cellDecision.reasonRu,cellDecision.sources);
  for(const target of frenchGroups){const g=features[target],a=Math.max(1859,g.properties.FromYear),b=Math.min(1866,g.properties.ToYear);if(a>b)continue;const remove=rawParts(g).flatMap((p,i)=>componentHash(p)===hash?[i]:[]);if(remove.length)exclude(target,a,b,remove,saigon);}
 }
 // A small Davao Gulf cell is the only raw representation of the Sultanate
 // of Maguindanao for 1612–1847 even though its principal centre was Cotabato.
 // Spanish colonial claim and actual control must not be conflated here.
 const davao=d('The Maguindanao and Buayan power centres were based in the lower and upper Pulangi valley; the source polygon instead lies in Davao Gulf. Davao contained local datus, and Dutch accounts recorded several rulers in the 1620s; Cotabato ceded Davao in 1844 but acknowledged by 1847 that the local datus no longer obeyed the sultan. Spanish effective conquest began in 1848. The source cell cannot establish a boundary for any of these authorities.','Центры Магинданао и Буаяна располагались в нижнем и верхнем течении Пуланги; исходная ячейка лежит в заливе Давао. Нидерландские сведения 1620-х гг. называют нескольких местных правителей. Султан Котабато уступил Давао в 1844 г., но к 1847 г. признал неподчинение местных дату; фактическое испанское завоевание началось в 1848 г. Контур не позволяет установить границы ни одной из этих властей.',['https://cpdo.davaocity.gov.ph/wp-content/uploads/2016/10/Vol1CLUP2013-202220151215084007.pdf','https://ecommons.cornell.edu/bitstream/handle/1813/57550/082.pdf?sequence=1andisAllowed%3Dy','https://publishing.cdlib.org/ucpressebooks/public/book/muslim-rulers-and-rebels-everyday-politics-and-armed-separatism-in-the-southern-philippines.html','https://davaocity.gov.ph/wp-content/uploads/2018/09/Davao-History.pdf']);
 const davaoCell=rawParts(features[8613])[0];assert.equal(features[8613].properties.Name,'Sultanate of Maguindanao');assert.equal(componentHash(davaoCell),componentHash(rawParts(features[11490])[0]));
 assert.equal(componentHash(davaoCell),davaoCoast.sourcePartHash);
 assert.equal(davaoCoast.datasetSha256,independentIslands.source.sha256);
 const earliestRegionalDavao={
  ...d('School-scale generalization for the pre-1626 period. The Davao Gulf was inhabited and involved in regional trade before Spanish effective conquest; local communities and changing regional influences are a safer attribution than a surveyed state frontier. Specific chiefs and allegiances in 1612–1625 are not established. Only land within the pinned source cell is represented, not one sovereign state.',
   'Школьная генерализация до 1626 г. Залив Давао был заселён и участвовал в региональной торговле до испанского завоевания; показаны местные общины без утверждения точной принадлежности. Правители и степень зависимости в 1612–1625 гг. не установлены. Показана только суша исходной ячейки, не единое государство.',
   [...davao.sources,'https://studylib.net/doc/26210542/barangay---sixteenth-century-philippine-culture-and-society','https://i.samalcity.gov.ph/our-city/brief-history',independentIslands.source.url]),
  entity:'davao-gulf-local-authority',name:'Davao Gulf (local communities; generalized region)',nameRu:'Залив Давао (местные общины, обобщённо)',
 };
 const earliestDocumentedDavao={
  ...d('William Henry Scott describes Mangada of Candigar, son of Datu Buisan of Davao, and dates his expulsion from Sarangani by Maguindanao to 1626. A linguistic study citing Majul dates the probable onset of Maguindanao expansion into the Sarangani and Davao region to 1625, but not a surveyed transfer of Davao. The 1628 report independently names gulf settlements. The land-only regional reconstruction from 1626 does not assign all settlements to Buisan, Mangada or Qudarat; local authority and shifting external influence are represented schematically.',
   'Уильям Генри Скотт описывает Мангаду из Кандигара, сына дату Буисана из Давао, и датирует его изгнание с Сарангани войсками Магинданао 1626 годом. Лингвистическое исследование со ссылкой на Махула относит вероятное начало экспансии в районе Сарангани и Давао к 1625 г., но не устанавливает границу или дату перехода Давао под власть султана. Донесение 1628 г. отдельно фиксирует поселения залива. С 1626 г. условно показана суша местных общин, без приписывания её целиком Буисану, Мангаде или Кударату.',
   ['https://studylib.net/doc/26210542/barangay---sixteenth-century-philippine-culture-and-society','https://pssc.org.ph/wp-content/pssc-archives/Philippine%20Journal%20of%20Linguistics/2003/JUNE%202003%2C%20VOL%2034%20No%201.pdf','https://edgedavao.net/vantage-points/2015/02/fast-backward-kingdom-of-iho-hijo/',davao.sources[0],independentIslands.source.url]),
  entity:'davao-gulf-local-authority',
  name:'Davao Gulf (local rulers; regional rivalry)',
  nameRu:'Залив Давао (местные правители, региональное соперничество)',
 };
 // The dated 1628 report names settlements, not surveyed state borders.
 // Use the same pinned land-only regional outline as the accepted later
 // reconstruction. Neither tribute nor a European claim is direct rule.
 const seventeenthDavao={
  ...d('The 30 August 1628 report of Daniel Ottens identifies Djabo and other settlements along the gulf. Dutch accounts in the 1620s describe several local rulers at Dabu. Maguindanao exercised varying influence and received tribute; seventeenth-century trade and rival chiefly networks are documented by Ruurdje Laarhoven. The schematic land outline is not one sovereign state, a fixed tributary boundary, or the extent of a particular ruler.',
   'Донесение Даниэля Оттенса от 30 августа 1628 г. называет Джабо и другие поселения залива. Нидерландские сведения 1620-х гг. описывают нескольких местных правителей Дабу. Влияние Магинданао и даннические связи менялись; торговые сети XVII века исследованы Рюрдье Лаарховен. Условный контур суши не означает единого государства, неизменной границы зависимости или владений отдельного правителя.',
   ['https://edgedavao.net/vantage-points/2015/02/fast-backward-kingdom-of-iho-hijo/','https://sejarah-nusantara.anri.go.id/hartakarun/item/16/','https://www.academia.edu/58831135/The_Chinese_at_Maguindanao_in_the_Seventeenth_Century','https://edgedavao.net/vantage-points/2019/05/fast-backward-the-gulf-of-davao/',davao.sources[0],davao.sources[3],independentIslands.source.url]),
  entity:'davao-gulf-local-authority',
  name:'Davao Gulf (local rulers; Maguindanao influence)',
  nameRu:'Залив Давао (местные правители, влияние Магинданао)',
 };
 const lateSeventeenthDavao={
  ...d('A secondary account of the 1678 VOC negotiations describes a Dutch claim to dependencies of the ruler of Kandahar and an attempt to have the Maguindanao sultan administer them on the company behalf. This is evidence of overlapping claims, not established Dutch administration in Davao. The 1699–1700 VOC observations document continuing chiefly networks and trade. The regional land outline represents local communities, not a measured frontier of any claimant.',
   'Вторичный источник о переговорах VOC 1678 г. описывает нидерландские притязания на зависимые владения правителя Кандахара и попытку поручить султану Магинданао управление от имени компании. Это свидетельство пересекающихся притязаний, а не доказательство нидерландского управления в Давао. Наблюдения VOC 1699–1700 гг. подтверждают сохранение сети местных дату и торговли. Региональный контур суши не является установленной границей чьих-либо владений.',
   ['https://edgedavao.net/vantage-points/2014/09/davao-ternate-link/','https://sejarah-nusantara.anri.go.id/hartakarun/item/16/','https://ejournals.ph/article.php?id=5142','https://edgedavao.net/vantage-points/2019/05/fast-backward-the-gulf-of-davao/',davao.sources[3],independentIslands.source.url]),
  entity:'davao-gulf-local-authority',
  name:'Davao Gulf (local rulers; competing claims)',
  nameRu:'Залив Давао (местные правители, пересекающиеся притязания)',
 };
 // The scholarly introduction to the 1700 VOC archival letter documents tribute and trade, not a
 // uniform state frontier. Restore only land in the pinned source cell;
 // the collective regional attribution does not imply one sovereign.
 const earlyDavao={
  ...d('The scholarly introduction to the 1700 letter of Sultan Kuda in the VOC archive documents tribute and trade from the Davao Gulf to Maguindanao and a wider network of datus. Local chiefly settlements persisted, including indigenous communities on Samal; Forrest recorded settlements on the eastern shore in 1775. Allegiances varied. The clipped source cell is a schematic regional reconstruction, not a continuous surveyed jurisdiction of the sultan, one datu or one independent state.',
   'Научный комментарий к письму султана Куды 1700 г. из архива VOC описывает даннические и торговые связи залива Давао с Магинданао и сеть местных дату. Сохранялись местные поселения, в том числе общины Самала; Форрест в 1775 г. описал поселения восточного берега по собранным сведениям. Подчинённость менялась. Показана условная региональная реконструкция суши исходной ячейки, а не единое государство или установленная граница власти султана либо отдельного дату.',
   ['https://sejarah-nusantara.anri.go.id/hartakarun/item/16/','https://edgedavao.net/vantage-points/2015/02/fast-backward-kingdom-of-iho-hijo/','https://i.samalcity.gov.ph/our-city/brief-history','https://www.academia.edu/127094528/Magindanao_1860_1888_The_Career_of_Datu_Utto_of_Buayan',davao.sources[0],independentIslands.source.url]),
  entity:'davao-gulf-local-authority',
  name:'Davao Gulf (local communities; Maguindanao influence)',
  nameRu:'Залив Давао (местные общины, влияние Магинданао)',
 };
 const nineteenthDavao={
  ...d('By the beginning of the nineteenth century the Maguindanao sultanate was in economic decline. Regional accounts describe Davao chiefly authority and separate Samal leadership, with varying tributary ties and rivalries. Neither Datu Bago nor one sovereign is assigned all of this generalized source-cell land; the precise year of changing allegiances and the chiefly boundaries are unknown.',
   'К началу XIX века султанат Магинданао переживал экономический упадок. Источники описывают местную власть в Давао и отдельных вождей Самала, меняющиеся даннические отношения и соперничество. Условный контур суши исходной ячейки не означает власть дату Баго или единого правителя над всем заливом; точные даты изменения зависимости и границы вождеств неизвестны.',
   [davao.sources[2],davao.sources[0],'https://www.friendlyborders.org/news/the-sama-indigenous-group/','https://i.samalcity.gov.ph/our-city/brief-history','https://www.academia.edu/127094528/Magindanao_1860_1888_The_Career_of_Datu_Utto_of_Buayan',independentIslands.source.url]),
  entity:'davao-gulf-local-authority',
  name:'Davao Gulf (local chiefly communities)',
  nameRu:'Залив Давао (местные общины и вождества)',
 };
 for(const [from,to,decision] of [[1612,1625,earliestRegionalDavao],[1626,1627,earliestDocumentedDavao],[1628,1677,seventeenthDavao],[1678,1699,lateSeventeenthDavao],[1700,1799,earlyDavao],[1800,1838,nineteenthDavao]]){
  exclude(8613,from,to,[0],decision);
  restorations.push({source:8613,part:0,from,to,hash:davaoCoast.sourcePartHash,decision,geometry:davaoCoast.geometry,outline:{type:'MultiPolygon',coordinates:[davaoCell]}});
 }
 const localDavao={
  ...d('Bago and allied communities held the Davao area by 1839. Samal had local datus and its chiefly communities had tributary relationships. The proposed 1844 cession did not produce Spanish administration before the 1848 campaign. Only the relevant land in the imported cell is shown, using a generalized shoreline. The exact chiefly jurisdictions are undocumented.',
   'К 1839 году район Давао находился под властью дату Баго и союзных общин. На Самале действовали местные дату и сохранялись отношения зависимости. Уступка 1844 года не установила испанское управление до кампании 1848 года. Показана суша в пределах исходной ячейки по генерализованному береговому контуру. Точные границы владений дату неизвестны.',
   ['https://lissp2.davaocity.gov.ph/uploads/items/99371/Ordinance%20no.%20000430-18.pdf','https://davaocity.gov.ph/wp-content/uploads/2018/09/Davao-History.pdf','https://samalcity.gov.ph/our-city/brief-history',davao.sources[0],davao.sources[1],independentIslands.source.url]),
  entity:'davao-gulf-local-authority',
  name:'Davao Gulf (local chiefly authority)',
  nameRu:'Залив Давао (местные общины под властью дату)',
 };
 exclude(8613,1839,1847,[0],localDavao);
 restorations.push({source:8613,part:0,from:1839,to:1847,hash:davaoCoast.sourcePartHash,decision:localDavao,geometry:davaoCoast.geometry,outline:{type:'MultiPolygon',coordinates:[davaoCell]}});
 let spanishDavaoYears=0;
 for(const [target,f] of features.entries())if(['Spanish Empire','(Spanish Empire)'].includes(f.properties.Name)&&f.properties.ToYear>=1612&&f.properties.FromYear<=1847){
  const from=Math.max(1612,f.properties.FromYear),to=Math.min(1847,f.properties.ToYear);
  if(!rawParts(f).some(p=>intersectsBox(box(p),box(davaoCell))&&polygonClipping.intersection(p,davaoCell).length))continue;
  subtractions.push({target,source:8613,part:0,from,to,decision:davao});if(!f.properties.Components)spanishDavaoYears+=to-from+1;
 }
 assert.equal(spanishDavaoYears,236);
 const geneva=d('The Geneva accords replaced French Indochina with sovereign Cambodia and Laos and provisional Vietnamese regroupment zones. Residual French military presence was not French sovereign territory.','Женевские соглашения закрепили независимость Камбоджи и Лаоса, а во Вьетнаме — временные зоны перегруппировки. Оставшееся присутствие французских войск не означает суверенитет Франции.',['https://peacemaker.un.org/en/node/9753','https://www.cheminsdememoire.gouv.fr/fr/14-septembre-1956-les-francais-quittent-lindochine']);
 exclude(13129,1954,1955,[10,11],geneva);exclude(13137,1954,1955,[22,26],geneva);
 // The small source land cell in the Vietnamese interior is not a separate
 // sovereign colony. Preserve it in the contemporary Vietnamese outline.
 exclude(13172,1956,1957,[5],geneva);exclude(13165,1956,1957,[22],geneva);addParts(13172,13153,1956,1957,[5],geneva);
 return {exclusions,transfers,restorations,subtractions,pending,groupLinks};
}

export const dutchCaribbeanPolygons = [
 {entity:'aruba',name:'Aruba',nameRu:'Аруба — страна Королевства Нидерландов',from:1986,part:3,
  hash:'a52ce20e0c58a974a7d62d29b521b8b21d584a5d7781dd91745aa58e6bc786e6',
  reason:'Aruba became a separate constituent country of the Kingdom of the Netherlands on 1 January 1986.',
  reasonRu:'1 января 1986 года Аруба вышла из Нидерландских Антил и стала отдельной страной в составе Королевства Нидерландов.'},
 {entity:'curacao',name:'Curaçao',nameRu:'Кюрасао — страна Королевства Нидерландов',from:2010,part:1,
  hash:'c8464b2cdb143b23c76bf71ab4eeed26d74413ec287ac14657e6e50213f46837',
  reason:'On 10 October 2010 Curaçao became a constituent country of the Kingdom of the Netherlands.',
  reasonRu:'С 10 октября 2010 года Кюрасао — отдельная страна в составе Королевства Нидерландов.'},
 {entity:'bonaire',name:'Bonaire',nameRu:'Бонайре — особый муниципалитет Нидерландов',from:2010,part:2,
  hash:'b7039b0c37dfb66e0127c65baf073d8bb33a1faad692265b5af48e3f9ac29c8d',
  reason:'Bonaire became a public body (special municipality) of the Netherlands on 10 October 2010.',
  reasonRu:'С 10 октября 2010 года Бонайре входит в Нидерланды как особый муниципалитет.'},
];

function restoreDutchCaribbeanPolygons(features) {
 const sources=[DUTCH_TRANSITIONS,DUTCH_SOURCE,ANTILLES_MAP_1989];
 return dutchCaribbeanPolygons.flatMap(d=>[[11956,d.part,d.from,2023],[13642,d.part-1,2024,2024]].map(([source,part,from,to])=>{
  const feature=features[source];
  assert.equal(feature.properties.Name,'Netherlands Antilles');
  assert.equal(feature.properties.Wikidata,'Q25227');
  assert.ok(feature.properties.FromYear<=from&&feature.properties.ToYear>=to);
  const polygon=rawParts(feature)[part];
  assert.equal(componentHash(polygon),d.hash);
  return {source,part,from,to,hash:d.hash,geometry:{type:'MultiPolygon',coordinates:[polygon]},decision:{
   ...d,sources,
   reason:`${d.reason} The map depicts the status at year end with the same year's generalized source component.`,
   reasonRu:`${d.reasonRu} Показан статус на конец года. Сохранён приближённый островной контур источника за тот же год.`,
  }};
 }));
}

// Regional teaching layer for historically mixed areas. Preserve separately
// documented strongholds; never assign the residual to a single belligerent.
export const schoolMixedGroups=['Corsica','Малакка','Цейлон — война VOC','Кохинхина — кампания 1859 года','Кохинхина — поэтапная уступка','Горе — материковый контур','Дения — материковый контур',...exactSchoolRegionTitles.map(title=>exactConflictGroupPrefix+title)];
export function schoolMixedGeometry(polygon,year,group){
 const cores=documentedCores.filter(c=>(group==='Corsica'||group===exactConflictGroupPrefix+exactSchoolRegionTitles[0])?c.id==='cap-corse':group==='Малакка'?c.id==='malacca-fort':group==='Цейлон — война VOC'&&c.id.startsWith('ceylon-'));
 const masks=cores.filter(c=>c.periods.some(p=>p.from<=year&&year<=p.to)).map(c=>c.mask);
 return {type:'MultiPolygon',coordinates:masks.length?polygonClipping.difference(polygon,...masks):[polygon]};
}
// These source footprints can intersect existing contemporaneous polities.
 // Preserve their already drawn territory. Only the uncovered residual is
 // assigned a neutral regional teaching label, never a new sovereign border.
export function schoolRegionalResidual(geometry,neighbors){
 const bounds=p=>{let x=Infinity,y=Infinity,X=-Infinity,Y=-Infinity;for(const [a,b] of p[0]){x=Math.min(x,a);y=Math.min(y,b);X=Math.max(X,a);Y=Math.max(Y,b);}return [x,y,X,Y];};
 const boxes=geometry.coordinates.map(bounds);
 const cuts=[];
 for(const other of neighbors){
  for(const p of other.type==='Polygon'?[other.coordinates]:other.coordinates){
   const b=bounds(p);
   if(boxes.some(a=>a[0]<b[2]&&a[2]>b[0]&&a[1]<b[3]&&a[3]>b[1]))cuts.push(p);
  }
 }
 return {type:'MultiPolygon',coordinates:cuts.length?polygonClipping.difference(geometry.coordinates,...cuts):geometry.coordinates};
}
function restoreSchoolMixedRegions(batch,features){
 const seen=new Set();let count=0;
 for(const issue of batch.pending){
  if(!schoolMixedGroups.includes(issue.group))continue;
  const {group,source,part,hash}=issue,polygon=rawParts(features[source])[part];
  assert.equal(componentHash(polygon),hash);
  for(let year=issue.from;year<=issue.to;year++){
   const key=group+':'+hash+':'+year;if(seen.has(key))continue;seen.add(key);count++;
   let name,nameRu,reason,reasonRu,sources;
   if(group==='Corsica'){
    name=year<1764?'Corsica (Paoli republic and Genoese strongholds)':'Corsica (Paoli republic and coastal garrisons)';
    nameRu=year<1764?'Корсика (республика Паоли и генуэзские гарнизоны)':'Корсика (республика Паоли и прибрежные гарнизоны)';
    reason='Paoli controlled most of Corsica; Genoese fortified coastal towns remained, with French garrisons in several towns from 1764. The generalized region is not a claim of uniform rule. Internal borders are not shown; the separately documented Cap Corse core is excluded from this region.';
    reasonRu='Республика Паоли контролировала большую часть Корсики; сохранялись генуэзские укреплённые города, с 1764 г. в ряде городов находились французские гарнизоны. Обобщённая область не означает единой власти. Внутренние границы не показаны; отдельно подтверждённый участок Кап-Корса исключён.';
    sources=[...territorialResolutions.pendingIslandReviews.Corsica.sources,...corsicaCore.sources];
   }else if(group==='Малакка'){
    name='Malacca region (VOC and neighbouring local authorities)';nameRu='Район Малакки (VOC и соседние местные владения)';
    reason='VOC captured Malacca in 1641 with Johor support; local jurisdictions and dependencies persisted. The region is not a Dutch sovereign frontier. Internal borders are not shown; the separately documented fortified core is excluded.';
    reasonRu='VOC захватила Малакку в 1641 г. при поддержке Джохора; сохранялись соседние местные владения и зависимости. Область не является границей нидерландского суверенитета. Внутренние границы не показаны; отдельно подтверждённый участок крепости исключён.';
    sources=[...territorialResolutions.pendingIslandReviews['Малакка'].sources,...malaccaCore.sources];
   }else if(group.startsWith('Кохинхина')){
    if(part===10){
     name='Central Highlands (local communities; generalized region)';
     nameRu='Центральное нагорье (местные общины, обобщённо)';
     reason='This inland cell is outside the Mekong delta. Local communities maintained varying relations with the Nguyen and Cambodian courts, not uniform colonial or royal administration. The generalized source footprint is not the boundary of an independent state; internal borders are not shown.';
     reasonRu='Ячейка Центрального нагорья лежит вне дельты Меконга. Местные общины поддерживали неодинаковые отношения с дворами Нгуен и Камбоджи; единого колониального или царского управления не установлено. Обобщённый исходный участок не является границей отдельного государства; внутренние границы не показаны.';
     sources=[...issue.sources,'https://www.gutenberg.org/files/46559/old/46559-h/46559-h.htm'];
    }else{
     assert.equal(part,9);assert.ok(year>=1862&&year<=1866);
     name='Cochinchina (French east and Nguyen west; generalized region)';
     nameRu='Кохинхина (французский восток и владения Нгуен на западе, обобщённо)';
     reason='The treaty of 1862 ceded Gia Dinh, Dinh Tuong and Bien Hoa to France. Vinh Long, An Giang and Ha Tien remained under Nguyen authority until the French occupation of 1867. The source region combines different jurisdictions; it does not establish their common or internal borders.';
     reasonRu='По договору 1862 г. Франции уступлены Зядинь, Диньтыонг и Бьенхоа. Виньлонг, Анзянг и Хатьен оставались под властью Нгуен до французского захвата 1867 г. Обобщённая область объединяет разные владения, не является единым государством; внутренние границы не показаны.';
     sources=[...issue.sources,'https://mjp.univ-perp.fr/constit/vn1862.htm','https://www.cambridge.org/core/journals/journal-of-southeast-asian-history/article/abs/debate-on-a-legal-code-for-colonial-cochinchina-the-1869-commission/5A681F31D0CEA51953577CC21F8A6744'];
    }
   }else if(group==='Горе — материковый контур'){
    name='Cape Verde peninsula (Lebu communities; generalized region)';
    nameRu='Полуостров Зелёный Мыс (общины лебу, обобщённо)';
    reason='The source cell represents the mainland near Dakar, not the island of Gorée. Lebu communities inhabited the peninsula before the French occupation of Dakar in 1857. Gorée was under British control until 1817 and then French control; neither claim establishes ownership of the mainland. The approximate source footprint is not an exact Lebu frontier; internal borders are not shown.';
    reasonRu='Исходная ячейка обозначает материковый район Дакара, а не остров Горе. На полуострове жили общины лебу до французского занятия Дакара в 1857 г. Британское управление островом Горе до 1817 г. и последующее французское управление не устанавливают власть над материком. Обобщённый контур не является точной границей владений лебу; внутренние границы не показаны.';
    sources=[...issue.sources,'https://onlinelibrary.wiley.com/doi/10.1155/2012/589758'];
   }else if(group==='Дения — материковый контур'){
    assert.equal(source,4524);assert.equal(part,0);
    name=year<1092?'Former mainland Dénia (Hudid possessions; generalized region)':year===1092?'Former mainland Dénia (Almoravid takeover; generalized region)':'Former mainland Dénia (Almoravid region; generalized outline)';
    nameRu=year<1092?'Бывшая материковая Дения (владения Худидов, обобщённо)':year===1092?'Бывшая материковая Дения (переход к Альморавидам, обобщённо)':'Бывшая материковая Дения (область Альморавидов, обобщённо)';
    reason='The mainland taifa lost independence in 1076 and entered the Hudid possessions; Almoravid control was established in 1092. The independent island polity survives separately. This generalized residual does not assign a precise frontier between Dénia, Tortosa and the surrounding territories; internal borders are not shown.';
    reasonRu='Материковая тайфа потеряла самостоятельность в 1076 г. и вошла во владения Худидов; в 1092 г. установилась власть Альморавидов. Островная тайфа показана отдельно. Обобщённый остаток не устанавливает точной границы Дении, Тортосы и соседних владений; внутренние границы не показаны.';
    sources=[...issue.sources,'https://publicacions.iec.cat/repository/pdf/00000187/00000084.pdf','https://dialnet.unirioja.es/servlet/libro?codigo=736952','https://www.enciclopedia.cat/gran-enciclopedia-catalana/regne-de-denia'];
   }else if(group.startsWith(exactConflictGroupPrefix)){
    const title=group.slice(exactConflictGroupPrefix.length);
    assert.ok(exactSchoolRegionTitles.includes(title));
    if(title===exactSchoolRegionTitles[0]){
     name='Corsica transition (French claims and Paoli republic)';
     nameRu='Корсика (французская уступка и сопротивление Паоли)';
     reason='Genoa ceded its rights to France on 15 May 1768; Paoli continued resistance until 1769. The separately documented French-controlled Cap Corse core is excluded. The remaining island is a generalized region of contested control, not an independent new state.';
     sources=[...issue.sources,'https://www.treccani.it/enciclopedia/pasquale-paoli_%28Dizionario-Biografico%29/','https://www.napoleon.org/en/magazine/itineraries/napoleon-and-corsica/'];
    }else if(title===exactSchoolRegionTitles[1]){
     name='Gold Coast region (Asebu and neighbouring authorities; Dutch fort)';
     nameRu='Золотой Берег (Асебу и соседние владения; нидерландский форт)';
     reason='Local African authorities persisted around Mouri; Fort Nassau was a Dutch trading establishment. Its treaty rights to the coastal strip did not establish Dutch, Danish or Swedish sovereignty over the entire mainland region.';
     sources=[...issue.sources,'https://mass.cultureelerfgoed.nl/fort-nassau','https://gmmb.gov.gh/cape-coast-castle-cape-coast-1653/'];
    }else if(title===exactSchoolRegionTitles[2]){
     name=year===1552?'Muscat coast (Ottoman expedition and Portuguese return)':'Muscat coast (Portuguese port and Omani hinterland)';
     nameRu=year===1552?'Побережье Маската (османский поход и возвращение португальцев)':'Побережье Маската (португальский порт и местные владения Омана)';
     reason='Piri Reis captured Muscat in 1552; Portuguese occupation resumed after his departure. Naval conflict continued through 1555. Port occupation does not establish sovereignty over the surrounding Omani coastal strip.';
     sources=[...issue.sources,'https://qdl.qa/en/archive/81055/vdc_100023373225.0x000050','https://sabrizain.org/malaya/library/portrecords.pdf'];
    }else if(title===exactSchoolRegionTitles[4]){
     name='South Arabian region (Aksumite–Sasanian transition)';
     nameRu='Южная Аравия (переход от аксумской к сасанидской власти)';
     reason='Persian intervention ended Ethiopian predominance in Yemen in the later sixth century, initially with a local client ruler. Accounts disagree about the sequence and timing of the expeditions; the duplicate source footprints do not establish the limits of control in either 577 or 578.';
     sources=[...issue.sources,'https://www.iranicaonline.org/articles/arabia-ii-sasanians-and-arabia/','https://www.iranicaonline.org/articles/arab-i/','https://www.iranicaonline.org/articles/ethiopia/'];
    }else if(title===exactSchoolRegionTitles[5]){
     name='Eastern Khwarazm vicinity (generalized Kyzylkum region)';
     nameRu='Восточные окрестности Хорезма (область Кызылкума, обобщённо)';
     reason='The cells lie in the desert east of the lower Oxus. The Afrighid tradition concerns Khwarazmian shahs; evidence of Kidarite and Hephthalite power in Bactria and surrounding regions does not identify these specific cells. No political frontier or independent desert polity is inferred.';
     sources=[...issue.sources,'https://www.iranicaonline.org/articles/al-e-afrig/','https://www.iranicaonline.org/articles/hephthalites/','https://www.iranicaonline.org/articles/kidarites/','https://www.iranicaonline.org/articles/khorasan-ii-pre-islamic-history/'];
    }else if(title===exactSchoolRegionTitles[6]){
     name='Ikaria (Hellenistic island communities; generalized region)';
     nameRu='Икария (эллинистические островные общины, обобщённо)';
     reason='Ikaria was within the Ptolemaic east Aegean network during much of the third century BCE. Epigraphic evidence does not settle the exact date or extent of Samian control. Philip V taking Samos does not establish that he took Ikaria. The island outline indicates geography, not a newly asserted state.';
     sources=[...issue.sources,'https://www.repository.cam.ac.uk/items/051977c1-2f63-4c87-8e44-f3a14745428e','https://visitikaria.gr/en/discover/monuments/archaeological-site-kambos'];
    }else{
     name=year<1536?'Southern Piedmont (local fiefs and imperial presence)':'Southern Piedmont (French and imperial contest)';
     nameRu=year<1536?'Южный Пьемонт (местные владения и имперское присутствие)':'Южный Пьемонт (французско-имперское соперничество)';
     reason='Bra and Cherasco had distinct legal and military histories. Cherasco was assigned to Beatrice of Portugal in 1531; Bra returned to French control in 1536; Cherasco changed military hands in 1537. The wider source contour is not a uniform sovereign territory.';
     sources=[...issue.sources,'https://www.treccani.it/enciclopedia/cherasco/','https://cherascocultura.it/quando-cherasco-divento-sabauda/'];
    }
    reasonRu=issue.reason+' Показана единая генерализованная географическая область, не отдельное государство; внутренние границы не показаны.';
   }else{
    const east=source===8785||source===8866&&part===12;
    name=east?'Ceylon coast (VOC and Kandy; generalized region)':year===1658?'Ceylon coast (VOC conquest; generalized region)':'Ceylon coast (Portuguese–VOC war; generalized region)';
    nameRu=east?'Побережье Цейлона (VOC и Канди, обобщённо)':year===1658?'Побережье Цейлона (завоевания VOC, обобщённо)':'Побережье Цейлона (война Португалии и VOC, обобщённо)';
    reason='The VOC and Kandy allied against Portugal in 1638. Batticaloa fell in 1638, Trincomalee in 1639, Galle and Negombo in 1640, Colombo in 1656 and Jaffna in 1658. The generalized coastal region is not a uniform sovereign frontier; internal borders are not shown and documented fort cores are excluded.';
    reasonRu='VOC и Канди заключили союз против Португалии в 1638 г. Баттикалоа захвачена в 1638 г., Тринкомали в 1639 г., Галле и Негомбо в 1640 г., Коломбо в 1656 г., Джафна в 1658 г. Обобщённая область побережья не означает единой власти; внутренние границы не показаны, отдельно подтверждённые участки крепостей исключены.';
    sources=[...issue.sources,'https://www.mdpi.com/2077-1444/16/4/529'];
   }
   const geometry=schoolMixedGeometry(polygon,year,group);assert.ok(geometry.coordinates.length);
   const regionalResidual=group.startsWith('Кохинхина')||group==='Горе — материковый контур'||group==='Дения — материковый контур'||(group.startsWith(exactConflictGroupPrefix)&&group!==exactConflictGroupPrefix+exactSchoolRegionTitles[0]);
   if(regionalResidual){reason+=' Existing mapped territories are preserved; only the uncovered portion of the source footprint is shown. This cartographic cut is not a dated boundary.';reasonRu+=' Уже нанесённые территории сохранены; показан только непокрытый остаток исходного контура. Этот картографический срез не является исторической границей.';}
   batch.restorations.push({source,part,from:year,to:year,hash,geometry,outline:{type:'MultiPolygon',coordinates:[polygon]},partitionKind:'school-mixed-region',regionalResidual,exactSchoolRegion:group.startsWith(exactConflictGroupPrefix),decision:{entity:'school-mixed-'+group+'-'+hash,name,nameRu,reason,reasonRu,sources:[...new Set(sources)]}});
  }
 }
 assert.equal(count,169);
 batch.pending=batch.pending.filter(i=>!schoolMixedGroups.includes(i.group));
}

export function normalizeHistoricalSource(source) {
  assert.equal(source.type,'FeatureCollection');
  const indochinaLabel=year=>year<=1866?['French campaign in Cochinchina','Французская кампания в Кохинхине']:year===1867?['French Cochinchina','Французская Кохинхина']:year<=1884?['French Cochinchina and Cambodia (source aggregate)','Французская Кохинхина и протекторат Камбоджа (сводный контур)']:year<=1886?['French possessions in Indochina (source aggregate)','Французские владения и протектораты в Индокитае (сводный контур)']:['French Indochina','Французский Индокитай'];
  const geometries = new Map(), records = [];
  const derivedExclusions=deriveConfirmedOverlapExclusions(source.features);
  // Small synthetic fixtures do not contain the pinned source indices.
  const batch=source.features.length>REVIEWED_SOURCE_MIN_FEATURES?deriveTerritorialBatch(source.features):{exclusions:[],pending:[],resolved:[],restorations:[],relabels:new Map(),attributions:[],count:0};
  if(batch.count){const secondary=deriveSecondaryTerritorialReviews(source.features);for(const key of ['exclusions','pending','restorations','attributions'])batch[key].push(...secondary[key]);
   const coast=deriveCeylonCoastalReviews(source.features,[...derivedExclusions,...batch.exclusions]);for(const key of ['exclusions','restorations','transfers'])batch[key].push(...coast[key]);
   const cape=deriveCapeTerritoryReviews(source.features,[...derivedExclusions,...batch.exclusions]);for(const key of ['exclusions','restorations','pending'])batch[key].push(...cape[key]);
   const war=deriveCeylonWarReviews(source.features,[...derivedExclusions,...batch.exclusions]);for(const key of ['exclusions','restorations','transfers','pending'])batch[key].push(...war[key]);
   const medieval=deriveMedievalAndUnionReviews(source.features,[...derivedExclusions,...batch.exclusions]);for(const key of ['exclusions','transfers','pending'])batch[key].push(...medieval[key]);batch.groupRebuilds=medieval.groupRebuilds;
   const colonies=deriveColonialAndSalonaReviews(source.features,[...derivedExclusions,...batch.exclusions]);for(const key of ['exclusions','transfers','restorations','subtractions','pending'])batch[key].push(...colonies[key]);batch.groupLinks=colonies.groupLinks;
   batch.restorations.push(...restoreDutchCaribbeanPolygons(source.features));
   // The old opposing claims remain excluded; the reconstructed three-part
   // island replaces the unresolved footprint, not either original owner.
   assert.equal(batch.pending.filter(p=>p.group==='Эльба'&&p.from===1797&&p.to===1798).length,2);
   batch.pending=batch.pending.filter(p=>!(p.group==='Эльба'&&p.from===1797&&p.to===1798));
   restoreSchoolMixedRegions(batch,source.features);
   const russian=deriveRussianAnnexationTransfers(source.features,[...derivedExclusions,...batch.exclusions]);
   batch.exclusions.push(...russian.exclusions);batch.transfers.push(...russian.transfers);
   const sakhalin=deriveSakhalinExchange1876(source.features,[...derivedExclusions,...batch.exclusions]);
   batch.exclusions.push(...sakhalin.exclusions);batch.transfers.push(...sakhalin.transfers);
   const alaska=deriveAlaskaCession1867(source.features,{sha256,componentHash,capitalInsideCountry,intersection:polygonClipping.intersection,difference:polygonClipping.difference,deriveExactTransfers:deriveRussianAnnexationTransfers,existingExclusions:[...derivedExclusions,...batch.exclusions],existingTransfers:batch.transfers});
   batch.exclusions.push(...alaska.exclusions);batch.transfers.push(...alaska.transfers);batch.pending.push(...alaska.pending);
   const nogai=deriveNogaiSplit(source.features,{sha256,componentHash,intersection:polygonClipping.intersection,existingExclusions:[...derivedExclusions,...batch.exclusions]});
   batch.exclusions.push(...nogai.exclusions);batch.restorations.push(...nogai.restorations);
   const fortRoss=deriveFortRossReview(source.features,{sha256,componentHash,capitalInsideCountry,existingExclusions:[...componentExclusions,...derivedExclusions,...batch.exclusions],existingTransfers:batch.transfers});
   batch.exclusions.push(...fortRoss.exclusions);batch.pending.push(...fortRoss.pending);
   const liaodong=deriveLiaodongReview(source.features,{sha256,componentHash,capitalInsideCountry,existingExclusions:[...componentExclusions,...derivedExclusions,...batch.exclusions],existingTransfers:batch.transfers});
   batch.exclusions.push(...liaodong.exclusions);batch.pending.push(...liaodong.pending);
   console.log('RUSSIA_SAKHALIN_EXCHANGE_1876 '+JSON.stringify(sakhalin.checks));
   // The identical pinned Tver cell is already painted over by the Moscow
   // source during 1482–1484. Before annexation the Tver cell takes precedence;
   // from the year-end 1485 slice keep Moscow and reject the Tver duplicate.
   const tver=russian.checks.find(c=>c.source===7517&&c.target===7533&&c.part===0&&c.from===1485&&c.to===1486&&c.status==='duplicate-excluded');
   if(tver){
    const from=1482,to=1484;
    const tverSource=source.features[tver.source],moscowSource=source.features[tver.target];
    const exclusions=[...derivedExclusions,...batch.exclusions];
    assert.ok([tverSource,moscowSource].every(f=>f.properties.FromYear===from&&f.properties.ToYear===1486));
    assert.ok([from,1483,to].every(y=>exclusionsFor(tver.source,y,exclusions).length===0&&exclusionsFor(tver.target,y,exclusions).length===0));
    batch.subtractions.push({target:tver.target,source:tver.source,part:tver.part,from,to,decision:{
     reason:'The Principality of Tver existed independently before the 1485 annexation. Subtract the pinned duplicate Tver outline from Moscow only before annexation; a school-scale correction, not a reconstruction of exact boundaries.',
     reasonRu:'До присоединения в 1485 г. Тверское княжество сохранялось как отдельное политическое образование. В 1482–1484 гг. его исходный контур исключён из дублирующей московской заливки. Точные исторические границы не реконструировались.',
     sources:['https://iriran.ru/sites/default/files/2022-06/Rus_k2021_.pdf#page=86','https://journal.tversu.ru/index.php/history/article/download/1184/824/1660#page=15']
    }});
   }
   console.log('RUSSIA_DATED_COMPONENT_TRANSFERS '+JSON.stringify(russian.checks));
  }
  derivedExclusions.push(...batch.exclusions);
  const pendingBySource=new Map();
  const attributionsBySource=new Map();
  for(const {source,...note} of batch.attributions){if(!attributionsBySource.has(source))attributionsBySource.set(source,[]);attributionsBySource.get(source).push(note);}
  for(const issue of batch.pending){
   if(issue.group==='Коморы')issue.sources=[...new Set([...(issue.sources??[issue.evidence]),comoroTraditionalRegions])];
   const geometryId=sha256(JSON.stringify(issue.geometry));geometries.set(geometryId,issue.geometry);
   if(!pendingBySource.has(issue.source))pendingBySource.set(issue.source,[]);
   pendingBySource.get(issue.source).push({part:issue.part,hash:issue.hash,from:issue.from,to:issue.to,group:issue.group,reason:issue.reason,evidence:issue.evidence,counterpartName:issue.counterpartName,geometryId,...(issue.sources?{sources:issue.sources}:{})});
  }
  const counts = {sourcePolities:0, sourceComposites:0, sourceRelations:0, zeroBoundaryRecords:0, revisions:0, uniqueGeometries:0, rejectedRevisions:0, reviewedNames:0};
  for (const [sourceIndex, feature] of source.features.entries()) {
    const p = feature.properties;
    assert.ok(['POLITY','RELATION'].includes(p.Type));
    const sourceFrom = p.FromYear, sourceTo = p.ToYear;
    assert.ok(Number.isInteger(sourceFrom) && Number.isInteger(sourceTo) && sourceFrom <= sourceTo && sourceFrom >= HISTORY_FIRST_YEAR && sourceTo <= HISTORY_LAST_YEAR, `Invalid dates at ${sourceIndex}`);
    const sourceName = p.Name.trim(), sourceWikidata = p.Wikidata ?? '';
    assert.ok(sourceName, `Empty name at ${sourceIndex}`);
    // The authors explicitly distinguish composite polities from their member
    // polygons; RELATION is a different semantic layer (not sovereignty).
    const list=value=>String(value??'').split(';').map(s=>s.trim()).filter(Boolean);
    const components=list(p.Components),memberOf=list(p.MemberOf);
    const role=p.Type==='RELATION'?'relation':/^\(.+\)$/.test(sourceName)?'composite':'polity';
    assert.equal(role==='polity',components.length===0,`Unexpected component encoding ${sourceIndex}`);
    counts[role==='polity'?'sourcePolities':role==='composite'?'sourceComposites':'sourceRelations']++;
    if (sourceFrom === 0 || sourceTo === 0) counts.zeroBoundaryRecords++;
    // Preserve original endpoints; the displayed calendar has no year zero.
    const from = sourceFrom === 0 ? 1 : sourceFrom, to = sourceTo === 0 ? -1 : sourceTo;
    assert.ok(from <= to, `Zero-only source record at ${sourceIndex} requires editorial review`);
    validateGeometry(feature.geometry);
    const sourceGeometryId = sha256(JSON.stringify(feature.geometry));
    const geometry=repairGeometry(feature.geometry,sourceGeometryId);
    if(territorialResolutions.kandy.indices.includes(sourceIndex)){
      assert.ok(capitalInsideCountry([80.635,7.29],feature.geometry),`Kandy missing from source ${sourceIndex}`);
      for(const port of [[79.86,6.93],[80.025,9.66],[80.22,6.03],[81.23,8.58],[81.69,7.71]])assert.ok(!capitalInsideCountry(port,feature.geometry),`Colonial port inside Kandy candidate ${sourceIndex}`);
    }
    const geometryId = sha256(JSON.stringify(geometry));
    validateGeometry(geometry);
    if (!geometries.has(geometryId)) geometries.set(geometryId, geometry);
    // Provisional source identity, never inferred from a similar display name.
    // A reviewed crosswalk can explicitly link variants later.
    const entityId = identity('source-'+role, sourceName, sourceWikidata);
    const base = {entityId, geometryId, role,components,memberOf,sourceSeshatId:String(p.SeshatID??''),sourceWikipedia:String(p.Wikipedia??''), ...(geometryId!==sourceGeometryId?{sourceGeometryId,geometryRepair:'retracted-zero-area-interior-edges'}:{}),name: sourceName, sourceName, sourceWikidata, sourceIndex, sourceFrom, sourceTo, from, to, nameStatus:'candidate', geometryStatus:'candidate'};
    const addOne = revision => {
      if(sourceName==='French Indochina'&&revision.to<1887){
        const [name,nameRu]=indochinaLabel(revision.to);
        revision={...revision,name,nameRu,nameStatus:'reviewed',review:{reason:[revision.review?.reason,'The Indochinese Union was established in 1887. Earlier source records represent a military campaign or earlier colonial possessions, not the later union.'].filter(Boolean).join(' '),reasonRu:[revision.review?.reasonRu,'Индокитайский союз учреждён в 1887 г.; ранние записи означают военную кампанию или предшествующие колониальные владения, а не союз. Сводный контур не устанавливает фактические пределы военного контроля.'].filter(Boolean).join(' '),sources:[...new Set([...(revision.review?.sources??[]),'https://mjp.univ-perp.fr/constit/vn1862.htm','https://blogs.loc.gov/international-collections/2018/03/early-european-resources-on-vietnam-at-the-library-of-congress/'])]}};
      }
      if(revision.to<1887&&revision.components.includes('French Indochina'))revision={...revision,sourceComponents:revision.sourceComponents??revision.components,components:revision.components.map(c=>c==='French Indochina'?indochinaLabel(revision.to)[0]:c)};
      const linked=(batch.groupLinks??[]).filter(t=>t.target===sourceIndex&&t.from<=revision.from&&t.to>=revision.to);
      if(linked.length){assert.equal(revision.role,'composite');revision={...revision,sourceComponents:revision.sourceComponents??revision.components,components:[...new Set([...revision.components,...linked.map(t=>t.name)])],review:{reason:[...new Set([revision.review?.reason,...linked.map(t=>t.decision.reason)].filter(Boolean))].join(' '),reasonRu:[...new Set([revision.review?.reasonRu,...linked.map(t=>t.decision.reasonRu)].filter(Boolean))].join(' '),sources:[...new Set([...(revision.review?.sources??[]),...linked.flatMap(t=>t.decision.sources)])]}};}
      const attribution=(attributionsBySource.get(sourceIndex)??[]).filter(issue=>issue.from<=revision.to&&issue.to>=revision.from);
      if(attribution.length)revision={...revision,territorialAttributions:attribution};
      const relabel=batch.relabels.get(sourceIndex);
      if(relabel)revision={...revision,name:relabel.name,nameRu:relabel.nameRu,entityId:identity('reviewed-territory','saint-croix'),nameStatus:'reviewed',review:{reason:relabel.reason,reasonRu:relabel.reasonRu,sources:relabel.sources}};
      const territorialIssues=(pendingBySource.get(sourceIndex)??[]).filter(issue=>issue.from<=revision.to&&issue.to>=revision.from);
      if(territorialIssues.length)revision={...revision,territorialIssues};
      let selection=reviewedGeometryParts(revision,derivedExclusions);
      const rebuild=(batch.groupRebuilds??[]).find(t=>t.target===sourceIndex&&t.from<=revision.from&&t.to>=revision.to);
      if(rebuild){assert.equal(revision.role,'composite');assert.equal(selection,null);selection=rebuild.parts;const d=rebuild.decision;revision={...revision,review:{reason:[revision.review?.reason,d.reason].filter(Boolean).join(' '),reasonRu:[revision.review?.reasonRu,d.reasonRu].filter(Boolean).join(' '),sources:[...new Set([...(revision.review?.sources??[]),...d.sources])]}};}
      const matchingTransfers=(batch.transfers??[]).filter(t=>t.target===sourceIndex&&t.from<=revision.from&&t.to>=revision.to);
      const matchingSubtractions=(batch.subtractions??[]).filter(t=>t.target===sourceIndex&&t.from<=revision.from&&t.to>=revision.to);
      const transfer=matchingTransfers[0];
      const preserveCoastalParts=matchingTransfers.length>0&&matchingTransfers.every(t=>t.decision.preserveCoastalParts);
      if(transfer){
        // Italy's sole raw 1944 component was the false Tianjin footprint;
        // its independently reviewed Elba transfer remains valid.
        if(selection?.length===0)assert.ok(sourceIndex===12929&&revision.from===1944&&matchingTransfers.every(t=>t.decision.group==='Эльба'),`Empty transfer target ${sourceIndex}/${revision.from}`);
        selection=[...(selection??rawParts(feature).map((_,part)=>({index:sourceIndex,part}))),...matchingTransfers.map(t=>({index:t.source,part:t.part}))];
        const decisions=matchingTransfers.map(t=>t.decision);
        const witnesses=matchingTransfers.flatMap(t=>t.temporalWitness?[t.temporalWitness]:[]);
        if(witnesses.length)revision={...revision,geometryTemporalWitnesses:witnesses};
        revision={...revision,review:{reason:[...new Set([revision.review?.reason,...decisions.map(d=>d.reason)].filter(Boolean))].join(' '),reasonRu:[...new Set([revision.review?.reasonRu,...decisions.map(d=>d.reasonRu)].filter(Boolean))].join(' '),sources:[...new Set([...(revision.review?.sources??[]),...decisions.flatMap(d=>d.sources)])]}};
      }
      if(matchingSubtractions.length){
        assert.notEqual(selection?.length,0);
        selection=selection??rawParts(feature).map((_,part)=>({index:sourceIndex,part}));
        const decisions=matchingSubtractions.map(t=>t.decision);
        revision={...revision,review:{reason:[...new Set([revision.review?.reason,...decisions.map(d=>d.reason)].filter(Boolean))].join(' '),reasonRu:[...new Set([revision.review?.reasonRu,...decisions.map(d=>d.reasonRu)].filter(Boolean))].join(' '),sources:[...new Set([...(revision.review?.sources??[]),...decisions.flatMap(d=>d.sources)])]}};
      }
      if(selection?.length===0){
        assert.ok(revision.review?.sources.length);
        revision={...revision,geometryStatus:'rejected'};
      }else if(selection){
        assert.ok(revision.review?.sources.length);
        const coordinates=selection.map(({index,part})=>{const g=source.features[index].geometry;const polygons=g.type==='Polygon'?[g.coordinates]:g.coordinates;assert.ok(polygons[part]);return polygons[part]});
        if(transfer&&!preserveCoastalParts)for(let i=coordinates.length-matchingTransfers.length;i<coordinates.length;i++){
          if(i===0)continue;
          const t=matchingTransfers[i-(coordinates.length-matchingTransfers.length)],previous=polygonClipping.union(...coordinates.slice(0,i)),overlap=polygonClipping.intersection(previous,coordinates[i]);
          if(t.decision.allowSourceOverlap){
            assert.ok(['Давао','Сун — объединение','Индия — британская оккупация','Индия — передача поселений','Тяньцзинь — фон','Кохинхина — региональный суверенитет','Россия — датированная передача'].includes(t.decision.group));assert.ok(polygonClipping.difference(coordinates[i],previous).length,`Transfer must retain part outside previous geometry ${sourceIndex}`);if(t.decision.group==='Давао')assert.ok(overlap.length);
          }else assert.equal(overlap.length,0,`Overlapping transfer ${sourceIndex}`);
        }
        const subtractions=matchingSubtractions.map(t=>({index:t.source,part:t.part}));
        const selected={type:'MultiPolygon',coordinates:subtractions.length?polygonClipping.difference(polygonClipping.union(...coordinates),...subtractions.map(({index,part})=>rawParts(source.features[index])[part])):rebuild||transfer&&!preserveCoastalParts?polygonClipping.union(...coordinates):coordinates};validateGeometry(selected);
        const selectedId=sha256(JSON.stringify(selected));geometries.set(selectedId,selected);
        revision={...revision,geometryId:selectedId,sourceGeometryId,geometryRepair:subtractions.length?'reviewed-difference-source-components':rebuild||transfer&&!preserveCoastalParts?'reviewed-union-source-components':'reviewed-source-components',geometryParts:selection,...(subtractions.length?{geometrySubtractions:subtractions}:{})};
      }
      const id = identity('revision', sourceIndex, sourceFrom, sourceTo, revision.geometryId, revision.from, revision.to, revision.name);
      records.push({id, ...revision});
      if (revision.nameStatus === 'reviewed') counts.reviewedNames++;
      if (revision.geometryStatus === 'rejected') counts.rejectedRevisions++;
    };
    const add=revision=>{
      const cuts=new Set([revision.from,revision.to+1]);
      if(sourceName==='French Indochina'||revision.components.includes('French Indochina'))for(const year of [1867,1868,1885,1887])if(revision.from<year&&revision.to>=year)cuts.add(year);
      for(const t of [...(batch.transfers??[]),...(batch.subtractions??[]),...(batch.groupRebuilds??[]),...(batch.groupLinks??[])])if(t.target===sourceIndex&&t.from<=revision.to&&t.to>=revision.from){cuts.add(Math.max(revision.from,t.from));cuts.add(Math.min(revision.to+1,t.to+1));}
      const sorted=[...cuts].sort((a,b)=>a-b);
      for(let i=0;i<sorted.length-1;i++)addOne({...revision,from:sorted[i],to:sorted[i+1]-1});
    };
    if (sourceName === 'Mali Federation' && from >= 1961 && sourceWikidata === 'Q216632') {
      add({...base, entityId:identity('reviewed-polity','republic-of-mali'), name:'Republic of Mali', nameRu:'Республика Мали', nameStatus:'reviewed', review:{reason:'Federation dissolved in 1960; later records refer to the Republic of Mali. Geometry remains unverified.',sources:MALI_SOURCES}});
    } else if (sourceName === 'Zimbabwe Rhodesia' && sourceWikidata === 'Q890120' && from === 1979 && to === 1982) {
      add(rhodesia1979Editorial(base));
      add({...base,from:1980,entityId:identity('source-polity','Republic of Zimbabwe','Q954'),name:'Republic of Zimbabwe',nameRu:'Республика Зимбабве',nameStatus:'reviewed',review:{reason:'Independence as the Republic of Zimbabwe on 18 April 1980; annual label reflects the new state, not a day-level boundary reconstruction. Geometry remains unverified.',sources:[ZIMBABWE_SOURCE]}});
    } else if(territorialResolutions.datedPostIndependenceNames.some(d=>d.source===sourceIndex)){
      const d=territorialResolutions.datedPostIndependenceNames.find(d=>d.source===sourceIndex);
      assert.equal(sourceName,d.sourceName);assert.ok(from<d.year&&d.year<=to);
      for(const r of editorialSegments(base,derivedExclusions)){
        if(r.from<d.year)add({...r,to:Math.min(r.to,d.year-1),name:d.name,nameRu:d.nameRu,nameStatus:'reviewed',review:{reason:d.reason,reasonRu:d.reasonRu,sources:d.sources}});
        if(r.to>=d.year)add({...r,from:Math.max(r.from,d.year)});
      }
    } else if(sourceIndex===territorialResolutions.vanuatuIndependence.source){
      const d=territorialResolutions.vanuatuIndependence,next=source.features[d.successor];
      assert.equal(sourceName,'New Hebrides');assert.equal(next.properties.Name,d.name);assert.equal(next.properties.FromYear,to+1);
      assert.deepEqual(rawParts(feature).map(componentHash).sort(),rawParts(next).map(componentHash).sort());
      add({...base,to:d.year-1});
      add({...base,from:d.year,entityId:identity('source-polity',next.properties.Name,next.properties.Wikidata??''),name:d.name,nameRu:d.nameRu,nameStatus:'reviewed',memberOf:[],...(base.memberOf.length?{sourceMemberOf:base.memberOf}:{}),review:{reason:d.reason,reasonRu:d.reasonRu,sources:d.sources}});
    } else if (sourceIndex===territorialResolutions.italy1861.source&&sourceName==='Kingdom of Sardinia'&&from===1861&&to===1861) {
      const d=territorialResolutions.italy1861,next=source.features[d.successor];assert.equal(next.properties.Name,'Kingdom of Italy');assert.equal(sha256(JSON.stringify(next.geometry)),sourceGeometryId);
      add({...base,entityId:identity('source-polity',next.properties.Name,next.properties.Wikidata),name:next.properties.Name,nameRu:'Королевство Италия',nameStatus:'reviewed',review:{reason:d.reason,reasonRu:d.reasonRu,sources:d.sources}});
    } else if (sourceName === 'Republic of Indonesia' && from === 1960 && to >= 1963 && capitalInsideCountry([138,-4], feature.geometry)) {
      add({...base, to:1962, geometryStatus:'rejected', review:{reason:'Source polygon includes western New Guinea before the 1963 transfer; excluded from candidate drawing until corrected geometry is sourced.',sources:[INDONESIA_SOURCE]}});
      add({...base, from:1963});
    } else for(const revision of editorialSegments(base,derivedExclusions))add(revision);
  }
  for(const r of batch.restorations){
   const raw=source.features[r.source],origin=records.find(x=>x.sourceIndex===r.source&&x.from<=r.from&&x.to>=r.from),d=r.decision;
   const label=d.transition&&r.from>=d.transition.year?d.transition:d;
   assert.ok(origin&&(!d.transition||r.to<d.transition.year||r.from>=d.transition.year));
   if(r.regionalResidual){
    const neighbors=records.filter(x=>x.role==='polity'&&x.geometryStatus==='candidate'&&x.from<=r.from&&x.to>=r.from).map(x=>geometries.get(x.geometryId));
    r.geometry=schoolRegionalResidual(r.geometry,neighbors);
    if(!r.geometry.coordinates.length&&(r.exactSchoolRegion||(r.source===4524&&r.part===0&&r.from>=1085&&r.from<=1093))){
     // Dénia is no longer an independent mainland taifa. A fully covered
     // footprint must not become a duplicate polygon. The independently
     // sourced dated city card explains the Hudid/Almoravid transition.
     // Exhaustion is verified independently from the final annual pack.
     continue;
    }
    assert.ok(r.geometry.coordinates.length,`Regional residual exhausted ${r.source}/${r.part}/${r.from}; separate historical attribution required`);
   }
   const geometryId=sha256(JSON.stringify(r.geometry));validateGeometry(r.geometry);geometries.set(geometryId,r.geometry);
   const sourceGeometryId=sha256(JSON.stringify(raw.geometry));
   const identitySource=d.identitySource===undefined?undefined:source.features[d.identitySource].properties;
   if(identitySource)assert.equal(identitySource.Name,d.identitySourceName??label.name);
   const restored={...origin,id:identity('restoration',r.source,r.hash,r.from,r.to,d.entity),entityId:identitySource?identity('source-polity',identitySource.Name,identitySource.Wikidata??''):identity(d.entityNamespace??'reviewed-territory',d.entity),name:label.name,nameRu:label.nameRu,role:'polity',nameStatus:'reviewed',geometryStatus:'candidate',geometryId,sourceGeometryId,geometryRepair:'reviewed-source-components',geometryParts:(r.parts??[r.part]).map(part=>({index:r.source,part})),from:r.from,to:r.to,editorialRestoration:true,components:[],memberOf:d.memberOf??[],sourceComponents:origin.sourceComponents??origin.components,sourceMemberOf:origin.sourceMemberOf??origin.memberOf,review:{reason:d.reason,reasonRu:d.reasonRu,sources:d.sources}};
   if(r.outline){
    const outlineGeometryId=sha256(JSON.stringify(r.outline));
    geometries.set(outlineGeometryId,r.outline);
    restored.geometryRepair='reviewed-map-partition';
    restored.mapPartition={kind:r.partitionKind??'regional-reconstruction',area:0,outlineGeometryId,evidence:d.sources[0]};
   }
   // A moved component has its own reviewed source geometry. Do not inherit
   // subtraction or date-witness metadata from the residual parent polygon.
   delete restored.territorialIssues;delete restored.territorialAttributions;delete restored.geometrySubtractions;delete restored.geometryTemporalWitnesses;
   records.push(restored);counts.reviewedNames++;
  }
  if(batch.count){
   const d=elba1797Partition,raw=source.features[d.source],origin=records.find(r=>r.sourceIndex===d.source&&r.from<=d.from&&r.to>=d.from);
   assert.ok(origin);assert.equal(componentHash(rawParts(raw)[d.part]),'c440529d0c7fde4ec1dbf13983ef01d0c128f86661e64156915318dd023a27c8');
   const outline={type:'MultiPolygon',coordinates:[d.outline]},outlineGeometryId=sha256(JSON.stringify(outline));geometries.set(outlineGeometryId,outline);
   for(const [area,geometry] of buildElbaPartition().entries()){
    validateGeometry(geometry);const geometryId=sha256(JSON.stringify(geometry));geometries.set(geometryId,geometry);
    const [entity,name,nameRu]=d.areas[area];
    const restored={...origin,id:identity('historical-map-partition',entity,d.from,d.to,geometryId),entityId:identity('reviewed-territory',entity),name,nameRu,role:'polity',nameStatus:'reviewed',geometryStatus:'candidate',geometryId,sourceGeometryId:sha256(JSON.stringify(raw.geometry)),geometryRepair:'reviewed-map-partition',geometryParts:[{index:d.source,part:d.part}],mapPartition:{area,outlineGeometryId,evidence:d.sources[0]},from:d.from,to:d.to,editorialRestoration:true,components:[],memberOf:[],sourceComponents:origin.sourceComponents??origin.components,sourceMemberOf:origin.sourceMemberOf??origin.memberOf,review:{reason:'Approximate manual digitization from the Tuscan historical atlas, section 8.19; modern generalized coastline, not a historical cadastral survey.',reasonRu:'Приблизительная оцифровка трёх владений по историческому атласу Тосканы (раздел 8.19, с. 114) с генерализованной современной береговой линией. Не является точной исторической кадастровой съёмкой. Британцы эвакуировались в 1797 году.',sources:d.sources}};
    delete restored.territorialIssues;delete restored.territorialAttributions;delete restored.geometrySubtractions;delete restored.geometryTemporalWitnesses;
    records.push(restored);counts.reviewedNames++;
   }
   for(const definition of documentedCores)for(const d of definition.periods){
    const index=d.part??definition.part,raw=source.features[d.source],origin=records.find(r=>r.sourceIndex===d.source&&r.from<=d.from&&r.to>=d.from),part=rawParts(raw)[index];
    assert.ok(origin);if(definition.hash)assert.equal(componentHash(part),definition.hash);
    const outline={type:'MultiPolygon',coordinates:[part]},outlineGeometryId=sha256(JSON.stringify(outline));geometries.set(outlineGeometryId,outline);
    const geometry=buildDocumentedCore(part,definition),geometryId=sha256(JSON.stringify(geometry));validateGeometry(geometry);geometries.set(geometryId,geometry);
    const defaultReview=definition.id==='cap-corse'?{reason:'Confirmed northern part of Cap Corse, using only a conservative interior cut of the generalized source coastline. Dal Passo fig. 2 and Carrington confirm historic geography; Macinaggio fell in March 1765, and French troops secured the cape in August 1768. The southern cut is NOT a historical frontier. The 1761–64 siege and the rest of Corsica remain unresolved.',reasonRu:'Восстановлена только северная часть Кап-Корса (по генерализованному береговому контуру). Карта административного деления 1770 года, рис. 2 Ф. Даль Пассо, и исследование Д. Каррингтон подтверждают географию района; Мацинажо оставлен генуэзским гарнизоном в марте 1765 года, весь полуостров заняли французы в августе 1768 года. Южный срез условный, не историческая граница. Осада и переход власти 1761–1764 годов, а также остальная Корсика остаются неуточнёнными.'}:{reason:'Conservative interior summit core around the surviving Church of Our Lady of the Mount, inside the captured fortress. Schouten’s 1641 report and the georeferenced reconstruction (2009, fig. 5) support the site, not a complete 1641 perimeter. The rectangle is a limited interior excerpt, NOT the fort wall or the colony’s political boundary.',reasonRu:'Восстановлен только небольшой внутренний участок на холме у сохранившейся церкви Святого Павла, внутри захваченной крепости. Отчёт Схаутена 1641 года и геопривязанная реконструкция (2009, рис. 5) подтверждают место, но не полную границу 1641 года. Прямоугольник — условный внутренний фрагмент, не стена крепости и не граница колонии.'};
    const review=definition.review??defaultReview;
    const restored={...origin,id:identity('historical-documented-core',d.entity,d.from,d.to,geometryId),entityId:identity('reviewed-territory',d.entity),name:d.name,nameRu:d.nameRu,role:'polity',nameStatus:'reviewed',geometryStatus:'candidate',geometryId,sourceGeometryId:sha256(JSON.stringify(raw.geometry)),geometryRepair:'reviewed-map-partition',geometryParts:[{index:d.source,part:index}],mapPartition:{kind:'documented-core',area:0,outlineGeometryId,evidence:definition.sources[0]},from:d.from,to:d.to,editorialRestoration:true,components:[],memberOf:d.memberOf??[],sourceComponents:origin.sourceComponents??origin.components,sourceMemberOf:origin.sourceMemberOf??origin.memberOf,review:{...review,sources:definition.sources}};
    delete restored.territorialIssues;delete restored.territorialAttributions;delete restored.geometrySubtractions;delete restored.geometryTemporalWitnesses;
    records.push(restored);counts.reviewedNames++;
   }
  }
  if(batch.count){
   for(const [d,entity,name,nameRu,reason,reasonRu] of [[saintMartinSpanish,'saint-martin-spanish','Saint Martin (Spanish occupation)','Сен-Мартен (испанская оккупация)','The Spanish took the island in 1633 and withdrew in 1648. The outline is a union of modern generalized island coastlines, not a survey of the seventeenth-century garrison or a claim of uniform local control. The later Franco-Dutch boundary is not inferred.','Испанцы заняли остров в 1633 году и покинули его в 1648 году. Контур объединяет современные генерализованные береговые линии; это не съёмка испанских укреплений и не доказательство повсеместного фактического контроля. Позднейшая франко-нидерландская граница не реконструирована.'],[saintMartinFrench,'saint-martin-french-occupation','Saint Martin (French occupation)','Сен-Мартен (французская оккупация)','France occupied the whole island from April 1672; Dutch control briefly resumed on 15–30 June 1676 before French control returned. The annual state represents year-end effective occupation, not annexation or repeal of the 1648 treaty. The generalized coastline is not a surveyed military boundary.','Франция заняла весь остров в апреле 1672 г.; 15–30 июня 1676 г. власть ненадолго перешла нидерландцам, затем восстановилась французская оккупация. Годовой срез показывает фактическое положение на конец года, а не аннексию или отмену договора 1648 г. Генерализованный береговой контур не является военной съёмкой.'],[tobagoDutch,'tobago-dutch','Tobago (Dutch colony)','Тобаго (нидерландская колония)','The Dutch took control after the Courland surrender in 1659; the conservative continuous interval ends in 1664 because sources differ on the subsequent conquest. The generalized modern island coastline represents colonial administration, not the extent of indigenous settlements or a surveyed territorial boundary.','После капитуляции курляндцев в 1659 г. контроль перешёл к нидерландцам; непрерывный период ограничен 1664 г., поскольку даты последующих захватов расходятся в источниках. Генерализованная современная береговая линия обозначает колониальную администрацию, а не границы поселений коренных народов или результаты исторической съёмки.']]){
   const geometry={type:'MultiPolygon',coordinates:d.coastline},geometryId=sha256(JSON.stringify(geometry));validateGeometry(geometry);geometries.set(geometryId,geometry);
   for(const [index,part,from,to] of d.periods){
    const f=source.features[index],origin=records.find(r=>r.sourceIndex===index&&r.from<=from&&r.to>=from&&!r.editorialRestoration),raw=rawParts(f)[part];assert.ok(origin);
    const outline={type:'MultiPolygon',coordinates:[raw]},outlineGeometryId=sha256(JSON.stringify(outline));geometries.set(outlineGeometryId,outline);
    const restored={...origin,id:identity('documented-island',index,from,to),entityId:identity('reviewed-territory',entity),name,nameRu,role:'polity',nameStatus:'reviewed',geometryStatus:'candidate',geometryId,sourceGeometryId:sha256(JSON.stringify(f.geometry)),geometryRepair:'reviewed-map-partition',geometryParts:[{index,part}],mapPartition:{kind:'documented-island',area:0,outlineGeometryId,evidence:d.sources[0]},from,to,editorialRestoration:true,components:[],memberOf:[],sourceComponents:origin.sourceComponents??origin.components,sourceMemberOf:origin.sourceMemberOf??origin.memberOf,review:{reason,reasonRu,sources:d.sources}};
    delete restored.territorialIssues;delete restored.territorialAttributions;delete restored.geometrySubtractions;delete restored.geometryTemporalWitnesses;records.push(restored);counts.reviewedNames++;
   }}
  }
  // A separate, explicitly approximate cartographic supplement for absent
  // independent island states. Never substitute modern boundaries wholesale.
  // Verify every applicable dated candidate has no intersecting land polygon.
  if(batch.count){
    const polygons=g=>g.type==='Polygon'?[g.coordinates]:g.coordinates;
    const bounds=polygon=>{let x=Infinity,y=Infinity,X=-Infinity,Y=-Infinity;for(const [a,b] of polygon[0]){x=Math.min(x,a);y=Math.min(y,b);X=Math.max(X,a);Y=Math.max(Y,b);}return [x,y,X,Y];};
    const intersects=(a,b)=>a[0]<=b[2]&&a[2]>=b[0]&&a[1]<=b[3]&&a[3]>=b[1];
    const cache=new Map(),parts=g=>{if(!cache.has(g))cache.set(g,polygons(g).map(p=>({p,b:bounds(p)})));return cache.get(g);};
    assert.equal(independentIslands.states.length,independentIslandGeometry.length);
    assert.equal(new Set(independentIslandGeometry.map(g=>g.iso)).size,independentIslandGeometry.length);
    for(const d of independentIslands.states){
      const evidence=independentIslandGeometry.find(g=>g.iso===d.iso);assert.ok(evidence);
      const raw=evidence.geometry;assert.equal(sha256(JSON.stringify(raw)),evidence.hash);const g={type:'MultiPolygon',coordinates:polygons(raw)},geometryId=sha256(JSON.stringify(g));validateGeometry(g);
      for(let idx=0;idx<records.length;idx++){const r=records[idx];if(r.role!=='polity'||r.geometryStatus!=='candidate'||r.to<d.from)continue;
        const other=geometries.get(r.geometryId);
        const overlap=parts(other).some(a=>parts(g).some(b=>intersects(a.b,b.b)&&polygonClipping.intersection(a.p,b.p).length));
        if(!overlap)continue;
        assert.ok(d.neighbors?.includes(r.sourceIndex),`Unexpected external boundary overlap ${d.iso}/${r.sourceIndex}/${r.name}/${r.from}-${r.to}`);
        assert.ok(!r.boundaryAdjustment,'Unreviewed multiple boundary adjustments');
        const clipped={type:'MultiPolygon',coordinates:polygonClipping.difference(polygons(other),polygons(g))};
        validateGeometry(clipped);const clippedId=sha256(JSON.stringify(clipped));geometries.set(clippedId,clipped);
        const from=Math.max(r.from,d.from);
        const adjusted={...r,id:identity('external-boundary-cut',r.id,from,r.to,geometryId),from,geometryId:clippedId,boundaryAdjustment:{baseGeometryId:r.geometryId,cuts:[{cutGeometryId:geometryId,iso:d.iso}]},review:{reason:[r.review?.reason,'Generalized land boundary excludes the separately sourced independent microstate.'].filter(Boolean).join(' '),reasonRu:[r.review?.reasonRu,'Контур согласован с генерализованной границей отдельного микрогосударства.'].filter(Boolean).join(' '),sources:[...new Set([...(r.review?.sources??[]),...d.sources,independentIslands.source.url])]}};
        if(r.from<from){records.splice(idx,1,{...r,to:from-1,id:identity('before-external-boundary-cut',r.id,from)},adjusted);idx++;}
        else records[idx]=adjusted;
      }
      geometries.set(geometryId,g);
      const segments=d.transition?[{...d,to:d.transition.year-1},{...d,...d.transition,from:d.transition.year,to:HISTORY_LAST_YEAR}]:[{...d,to:HISTORY_LAST_YEAR}];
      for(const s of segments){
        records.push({id:identity('external-island',d.iso,s.from,s.to),entityId:identity('external-island-polity',d.iso),geometryId,role:'polity',components:[],memberOf:[],sourceSeshatId:'',sourceWikipedia:'',sourceName:`Natural Earth: ${d.iso}`,sourceWikidata:d.wikidata,sourceIndex:evidence.neId,sourceFrom:d.from,sourceTo:HISTORY_LAST_YEAR,from:s.from,to:s.to,name:s.name,nameRu:s.nameRu,nameStatus:'reviewed',geometryStatus:'candidate',externalGeography:{iso:d.iso,neId:evidence.neId,datasetHash:independentIslands.source.sha256,url:independentIslands.source.url,kind:d.neighbors?'modern-stable-land-border':'modern-island-outline'},review:{reason:'Historically documented statehood; modern generalized land outlines only, not a dated boundary survey.',reasonRu:`${d.reasonRu} ${d.neighbors?'Сухопутный контур — современная генерализация Natural Earth 1:10 млн; он не является исторической съёмкой границы. Мелкие изменения границы не реконструированы.':'Береговой контур — современная генерализация Natural Earth 1:10 млн; он не является исторической съёмкой береговой линии. Мелкие острова, намыв и изменение берегов по годам не реконструированы. Морские границы не показаны.'}`,sources:[...d.sources,independentIslands.source.url]}});counts.reviewedNames++;
      }
    }
    // The admission dates establish sovereignty, not exact historical borders.
    // Use the first dated successor outline only for the documented transition gap.
    // Preserve existing neighboring borders, then partition only named predecessors.
    const ringArea=r=>Math.abs(r.slice(1).reduce((a,p,i)=>a+r[i][0]*p[1]-p[0]*r[i][1],0))/2;
    const area=g=>g.reduce((a,p)=>a+ringArea(p[0])-p.slice(1).reduce((s,r)=>s+ringArea(r),0),0);
    const overlaps=(a,b)=>parts(a).some(x=>parts(b).some(y=>intersects(x.b,y.b)&&polygonClipping.intersection(x.p,y.p).length));
    const saveGeometry=g=>{validateGeometry(g);const id=sha256(JSON.stringify(g));geometries.set(id,g);return id;};
    const un='https://www.un.org/en/about-us/growth-in-un-membership',decolonization='https://www.un.org/dppa/decolonization/en/history/former-trust-and-nsgts';
    const restitutions=[{index:11071,from:1816,name:'French India',nameRu:'Французская Индия (возвращённые поселения)',iso:'FRA',owners:[10983,10959,10953],parts:[5,6,7,8,9],initialParts:[7,9],sources:[INDIA_RESTITUTION,INDIA_OCCUPATION],note:'Пондишери и Чандернагор возвращены 4 декабря 1816 г., Карикал 13 января 1817 г., Маэ 22 февраля, Янаон 12 апреля.',restitution:true}];
    const colonialGaps=[
     {index:11576,from:1853,name:'New Caledonia',nameRu:'Новая Каледония (французское владение)',iso:'NCL',parts:[1],owners:[],colonial:true,sources:['https://www.legifrance.gouv.fr/jorf/id/JORFTEXT000000555817','https://mjp.univ-perp.fr/constit/nc1853.htm','https://www.unc.nc/wp-content/uploads/2021/11/Understanding-New-Caledonia-Web.pdf'],note:'24 сентября 1853 г. Франция объявила о присоединении Гранд-Тер. Показан юридический территориальный акт, не фактический охват управления над канакскими общинами. Луайоте не включены.'},
     {index:12107,from:1893,name:'Kerguelen (French possession)',nameRu:'Кергелен (французское владение)',iso:'ATF',parts:[0],owners:[],colonial:true,restoredSuccessor:true,sources:['https://taaf.fr/actualite/2-janvier-1893-une-date-historique-pour-kerguelen/','https://taaf.fr/collectivites/presentation-des-territoires/les-iles-australes/'],note:'2 января 1893 г. Франция официально подтвердила суверенитет над архипелагом. Использован только островной компонент карты 1895 г., а не весь исходный агрегат Индокитая.'}
    ];
    // The Welsh revolt did not establish today's boundaries or uninterrupted
    // control by either prince. Use the first subsequent dated source only
    // for the geographic footprint not already attributed in the same year.
    const welshSources=['https://www.biography.wales/article/s-GRUF-APC-1055.html','https://biography.wales/article/s-CADW-ABB-1111.html','https://research.bangor.ac.uk/files/22766847/IColcough_SJ.pdf','https://hwb.gov.wales/api/storage/77092d0f-7761-45b8-8fe4-ea077dfe57ea/Teyrnas%20Gwynedd.pdf','https://www.academia.edu/37905831/Anglo_Norman_Studies_XXX_The_Resurgence_of_Powys_in_the_Late_Eleventh_and_Early_Twelfth_Centuries'];
    const welshGaps=['Gwynedd','Powys'].map((name,i)=>{
      const groups=records.filter(r=>r.role!=='polity'&&r.from<=1094&&r.to>=1094&&r.components.some(n=>n===name||n==='Kingdom of '+name));
      assert.equal(groups.length,1,'Expected one source Welsh composite '+name);
      const component=groups[0].components.find(n=>n===name||n==='Kingdom of '+name);
      const candidates=source.features.map((f,index)=>({f,index})).filter(({f})=>f.properties.Type==='POLITY'&&f.properties.Name.trim()===component&&f.properties.FromYear===1099);
      assert.equal(candidates.length,1,'Expected first subsequent dated Welsh polygon '+component);
      return {index:candidates[0].index,from:1094,name:component,nameRu:i?'Поуис (область валлийского сопротивления)':'Гвинед (область валлийского сопротивления)',iso:'GBR',owners:[],welsh:true,sources:welshSources,note:'Восстание 1094 г., нормандское наступление 1098 г. и возвращение валлийских правителей в 1099 г. не устанавливают постоянную границу. Контур 1099 г. показан только пунктиром в слое политических связей как географический ориентир; это не утверждение о полном контроле конкретного правителя.'};
    });
    for(const d of [...independenceTransitions,postwarPoland,...restitutions,...colonialGaps,...welshGaps]){
      const f=source.features[d.index],p=f.properties,to=p.FromYear-1;
      assert.ok(to>=d.from&&to-d.from<5);
      if(d===postwarPoland){
        const owner=source.features[d.owners[0]];
        assert.ok(p.Name==='Republic of Poland'&&p.FromYear===1953&&sha256(JSON.stringify(f.geometry))===d.referenceHash&&
          owner.properties.Name==='Union of Soviet Socialist Republics'&&owner.properties.ToYear===1952&&
          sha256(JSON.stringify(owner.geometry))===d.ownerHash,'Unexpected source for the post-exchange Poland correction');
      }
      const raw=polygons(f.geometry),sources=d.restitution||d.colonial||d.welsh||d===postwarPoland?d.sources:[un,decolonization,...(d.sources??[])];
      for(let year=d.from;year<=to;year++){
        const selectedParts=year===d.from&&d.initialParts?d.initialParts:d.parts??raw.map((_,i)=>i);
        const outline={type:'MultiPolygon',coordinates:selectedParts.map(i=>raw[i])},outlineGeometryId=saveGeometry(outline);
        let candidate=outline;const trimGeometryIds=[];
        const checked=(op,r,fn)=>{try{return fn();}catch(e){throw new Error(`Transition ${d.iso}/${year} ${op} with ${r.sourceIndex} ${r.name}`,{cause:e});}};
        const active=records.filter(r=>r.role==='polity'&&r.geometryStatus==='candidate'&&r.from<=year&&r.to>=year);
        for(const r of active){
          if(d.welsh)break; // thematic reference, never an asserted sovereign boundary
          if(d.owners.includes(r.sourceIndex)&&!r.datedGeography)continue;
          const other=geometries.get(r.geometryId);
          if(checked('neighbor intersection',r,()=>overlaps(candidate,other))){
            candidate={type:'MultiPolygon',coordinates:checked('neighbor trim',r,()=>polygonClipping.difference(candidate.coordinates,polygons(other)))};
            trimGeometryIds.push(r.geometryId);
          }
        }
        assert.ok(area(candidate.coordinates)>area(outline.coordinates)*(d.welsh?0:0.95),`Too much neighboring land in ${d.iso}/${year}/${d.name}`);
        const geometryId=saveGeometry(candidate);
        for(let i=0;i<records.length;i++){
          const r=records[i];
          if(!d.restitution&&!d.cutOverlays&&r.role!=='polity'||r.geometryStatus!=='candidate'||r.from>year||r.to<year||!d.owners.includes(r.sourceIndex)||r.datedGeography)continue;
          const other=geometries.get(r.geometryId);if(!checked('predecessor intersection',r,()=>overlaps(candidate,other)))continue;
          const cutGeometryId=geometryId,baseGeometryId=r.boundaryAdjustment?.baseGeometryId??r.geometryId;
          const cuts=[...(r.boundaryAdjustment?.cuts??[]),{cutGeometryId,iso:d.iso}];
          const coordinates=checked('predecessor partition',r,()=>partitionHistoricalGeometry(polygons(geometries.get(baseGeometryId)),cuts.map(c=>polygons(geometries.get(c.cutGeometryId)))));
          const exhausted=!coordinates.length;
          const clippedId=exhausted?r.geometryId:saveGeometry({type:'MultiPolygon',coordinates});
          const adjusted={...r,id:identity('dated-boundary-cut',r.id,year,geometryId),from:year,to:year,geometryId:clippedId,geometryStatus:exhausted?'rejected':r.geometryStatus,boundaryAdjustment:{baseGeometryId,cuts,...(exhausted?{exhausted:true}:{})},review:{reason:[r.review?.reason,d===postwarPoland?'Remove the erroneous Polish coverage from the Soviet outline using the first post-exchange Polish candidate.':d.restitution?'Documented colonial restitution: former occupier outline partitioned using the first subsequent dated settlement outline.':'Documented independence: predecessor partitioned using a generalized dated successor outline.'].filter(Boolean).join(' '),reasonRu:[r.review?.reasonRu,d===postwarPoland?'Ошибочная польская часть советского контура исключена по ближайшему контуру Польши после обмена 1951 г.':d.restitution?'После возвращения колониальных поселений из контура оккупирующей державы исключены возвращённые территории по ближайшему датированному контуру.':'После документированной независимости из контура предшественника исключена территория нового государства по генерализованному контуру ближайшего последующего года.'].filter(Boolean).join(' '),sources:[...new Set([...(r.review?.sources??[]),...sources])]}};
          const split=[...(r.from<year?[{...r,id:identity('before-dated-cut',r.id,year),to:year-1}]:[]),adjusted,...(r.to>year?[{...r,id:identity('after-dated-cut',r.id,year),from:year+1}]:[])];
          records.splice(i,1,...split);i+=split.length-1;
        }
        const successor=records.find(r=>r.sourceIndex===d.index&&r.from<=p.FromYear&&r.to>=p.FromYear&&Boolean(r.editorialRestoration)===Boolean(d.restoredSuccessor)&&(!d.restoredSuccessor||r.name===d.name)&&!r.datedGeography);
        assert.ok(successor);
        records.push({id:identity(d.colonial?'dated-colonial-possession':d.restitution?'dated-colonial-restitution':'dated-independence',d.index,year),entityId:successor.entityId,geometryId,role:d.welsh?'relation':'polity',...(d.welsh?{sourceRole:'polity',sourceMemberOf:String(p.MemberOf??'').split(';').map(s=>s.trim()).filter(Boolean)}:{}),components:[],memberOf:d.welsh?records.filter(r=>r.role!=='polity'&&r.from<=year&&r.to>=year&&r.components.includes(d.name)).map(r=>r.name):[],...(d.colonial?{sourceMemberOf:String(p.MemberOf??'').split(';').map(s=>s.trim()).filter(Boolean)}:{}),sourceSeshatId:String(p.SeshatID??''),sourceWikipedia:String(p.Wikipedia??''),sourceName:p.Name.trim(),sourceWikidata:p.Wikidata??'',sourceIndex:d.index,sourceFrom:p.FromYear,sourceTo:p.ToYear,from:year,to:year,name:d.namesByYear?.[year]?.[0]??d.name,nameRu:d.namesByYear?.[year]?.[1]??d.nameRu,nameStatus:'reviewed',geometryStatus:'candidate',datedGeography:{referenceYear:p.FromYear,outlineGeometryId,trimGeometryIds,parts:selectedParts,...(d.welsh?{kind:'regional-reference'}:{})},review:{reason:`${d.welsh?'Welsh resistance and regional political identity during a disputed period, not uniform territorial control':d===postwarPoland?'Poland after the 1951 territorial exchange':d.colonial?'Documented colonial claim over the island, not exact effective territorial control':d.restitution?'Documented return of colonial settlements':'Documented independent state or provisional administrative zone in the transition year'}; ${d.welsh?'subsequent dated outline is a non-sovereign regional reference in the optional political relations layer':'generalized outline from first subsequent dated source, adjusted to avoid neighboring overlaps'}, not an exact contemporary boundary.`,reasonRu:`${d.welsh?'Область валлийского сопротивления, а не граница единовременной власти':d===postwarPoland?'Документированная территория Польши после обмена участками':d.colonial?'Документированное французское владение':d.restitution?'Возвращённые колониальные поселения':d.namesByYear||d.iso==='VNM'?'Административная зона':'Независимое государство'} в конце ${year} года. Контур основан на датированном источнике за ${p.FromYear} год${d.welsh?' и не заменяет политические полигоны': ' и согласован с соседними полигонами'}; точная граница переходного года не подтверждена. ${d.note??''}`,sources}});
        counts.reviewedNames++;
      }
    }
    // Six emirates federated on 2 December 1971. The seventh joined in
    // February 1972. Only split the later dated outline using an independently
    // sourced GENERALIZED administrative mask; do not claim a 1971 survey.
    const uaeMaskPath=new URL('../docs/historical-atlas-uae-rak-mask.json',import.meta.url);
    assert.ok(fs.existsSync(uaeMaskPath),'Missing committed Natural Earth Ras Al Khaimah mask');
    const rakMask=JSON.parse(fs.readFileSync(uaeMaskPath,'utf8'));
    assert.equal(rakMask.source,'https://github.com/nvkelso/natural-earth-vector/blob/ca96624a56bd078437bca8184e78163e5039ad19/geojson/ne_10m_admin_1_states_provinces.geojson');
    assert.equal(rakMask.iso,'AE-RK');assert.equal(rakMask.geometry.type,'MultiPolygon');
    assert.equal(rakMask.hash,'0146997274eb67675133a27680b4e3c0aadf1176a4788eda77a4ab1435041d4c');
    assert.equal(rakMask.hash,sha256(JSON.stringify(rakMask.geometry)));
    const uaeIndex=13350,uaeRaw=source.features[uaeIndex],uaeProps=uaeRaw.properties;
    assert.equal(uaeProps.Name,'United Arab Emirates');assert.ok(uaeProps.FromYear>1971&&uaeProps.FromYear<=1976);
    const uaeOutline={type:'MultiPolygon',coordinates:polygons(uaeRaw.geometry)},uaeOutlineId=saveGeometry(uaeOutline);
    let uaeLand=uaeOutline;const neighborTrims=[];
    for(const r of records.filter(r=>r.role==='polity'&&r.geometryStatus==='candidate'&&r.from<=1971&&r.to>=1971)){
      const other=geometries.get(r.geometryId);
      if(overlaps(uaeLand,other)){
        uaeLand={type:'MultiPolygon',coordinates:polygonClipping.difference(uaeLand.coordinates,polygons(other))};
        neighborTrims.push(r.geometryId);
      }
    }
    assert.ok(area(uaeLand.coordinates)>area(uaeOutline.coordinates)*0.85,'Federation outline lost substantial land to contemporary neighbors');
    const rakMaskId=saveGeometry(rakMask.geometry);
    const six={type:'MultiPolygon',coordinates:polygonClipping.difference(uaeLand.coordinates,rakMask.geometry.coordinates)},sixId=saveGeometry(six);
    const separate={type:'MultiPolygon',coordinates:polygonClipping.difference(uaeLand.coordinates,six.coordinates)},separateId=saveGeometry(separate);
    assert.ok(area(six.coordinates)>0&&area(separate.coordinates)>0);
    // UNESCO's independently located historical Dhayah cultural landscape, not
    // an arbitrary coastal city-centre approximation (outside the pinned ADM1 mask).
    const dhayah=[56+3/60+23/3600,25+53/60+1/3600];
    assert.ok(capitalInsideCountry(dhayah,rakMask.geometry),'Dhayah must lie in the pinned Ras Al Khaimah mask');
    assert.ok(capitalInsideCountry(dhayah,separate)&&!capitalInsideCountry(dhayah,six),'Dhayah must be outside the 1971 federation');
    assert.ok(capitalInsideCountry([54.55,24.37],six),'Abu Dhabi inland core must belong to the federation');
    const uaeSuccessor=records.find(r=>r.sourceIndex===uaeIndex&&r.name==='United Arab Emirates'&&r.from<=uaeProps.FromYear&&r.to>=uaeProps.FromYear&&!r.datedGeography);
    assert.ok(uaeSuccessor);
    const uaeSources=['https://www.nla.ae/en/our-history/historical-periods/the-formation-of-the-federation/','https://www.wipo.int/wipolex/en/text/440260','https://rakheritage.rak.ae/chapters/the-beginnings-of-the-uae/','https://whc.unesco.org/en/tentativelists/6463/',rakMask.source];
    for(const [name,nameRu,geometryId,cut,entityId,reasonRu] of [
      ['United Arab Emirates','ОАЭ (федерация шести эмиратов)',sixId,rakMaskId,uaeSuccessor.entityId,'2 декабря 1971 г. Абу-Даби, Дубай, Шарджа, Аджман, Умм-эль-Кайвайн и Фуджейра образовали федерацию; Рас-эль-Хайма вступила 10 февраля 1972 г.'],
      ['Ras al-Khaimah','Рас-эль-Хайма (до вступления в ОАЭ)',separateId,sixId,identity('reviewed-polity','ras-al-khaimah-1971'),'На конец 1971 г. Рас-эль-Хайма не входила в федерацию; вступление 10 февраля 1972 г.']
    ]){
      records.push({id:identity('uae-federation-partition',name,1971),entityId,geometryId,role:'polity',components:[],memberOf:[],sourceMemberOf:String(uaeProps.MemberOf??'').split(';').map(s=>s.trim()).filter(Boolean),sourceSeshatId:String(uaeProps.SeshatID??''),sourceWikipedia:String(uaeProps.Wikipedia??''),sourceName:uaeProps.Name.trim(),sourceWikidata:uaeProps.Wikidata??'',sourceIndex:uaeIndex,sourceFrom:uaeProps.FromYear,sourceTo:uaeProps.ToYear,from:1971,to:1971,name,nameRu,nameStatus:'reviewed',geometryStatus:'candidate',datedGeography:{referenceYear:uaeProps.FromYear,outlineGeometryId:uaeOutlineId,trimGeometryIds:[...neighborTrims,cut],parts:uaeOutline.coordinates.map((_,i)=>i)},review:{reason:'Federation membership at the end of 1971 is documented. The first subsequent Cliopatria outline is partitioned by the modern Natural Earth administrative mask, not a 1971 boundary survey. Contemporary neighboring land is preserved; islands and disputed frontiers are not independently adjudicated.',reasonRu:reasonRu+' Ближайший датированный контур разделён по современной генерализации Natural Earth 1:10 млн. Это не историческое межевание 1971 г.; спорные границы, острова и небольшие изменения территории отдельно не реконструированы.',sources:uaeSources}});
      counts.reviewedNames++;
    }
    // Both successor republics now cover the former federation. Do not draw a
    // sliver of a dissolved polity created by mismatched map generalizations.
    for(const [index,year,reason,reasonRu] of [
      [13206,1960,'The Mali Federation dissolved in 1960; the small remaining sliver is not a surviving federation.','Федерация Мали распалась в 1960 году; небольшой остаток несовпадающих контуров не является сохранившейся федерацией.'],
      [13227,1962,'Ruanda-Urundi became the two independent states of Rwanda and Burundi in 1962; the small remaining sliver is not Belgian Congo.','В 1962 году Руанда-Урунди разделилась на независимые Руанду и Бурунди; небольшой остаток контура не относится к Бельгийскому Конго.']
    ]){
      const r=records.find(r=>r.sourceIndex===index&&r.from===year&&r.to===year);assert.ok(r);
      if(r.geometryStatus==='candidate'){
        assert.ok(r.boundaryAdjustment&&area(polygons(geometries.get(r.geometryId)))<area(polygons(geometries.get(r.boundaryAdjustment.baseGeometryId)))*0.01);
        r.geometryStatus='rejected';r.review={...r.review,reason:r.review.reason+' '+reason,reasonRu:r.review.reasonRu+' '+reasonRu};
      }
    }
  }
  if(batch.count){
    const repairedModernIslands=applyReviewedModernIslandGeographies(records,geometries);
    applyDerbent1897ExternalSupplement(records,geometries,source.features[12145]);
    counts.reviewedModernIslandStates=repairedModernIslands.length;
    counts.reviewedModernIslandRevisions=repairedModernIslands.reduce((sum,r)=>sum+r.revisions,0);
    counts.reviewedModernIslandRecordYears=repairedModernIslands.reduce((sum,r)=>sum+r.years,0);
  }
  counts.revisions = records.length;
  counts.rejectedRevisions=records.filter(r=>r.geometryStatus==='rejected').length;
  const geometryReferences=r=>[r.geometryId,...(r.mapPartition?[r.mapPartition.outlineGeometryId]:[]),...(r.historicalSupplement?[r.historicalSupplement.baseGeometryId,r.historicalSupplement.outlineGeometryId,r.historicalSupplement.addedGeometryId]:[]),...(r.boundaryAdjustment?[r.boundaryAdjustment.baseGeometryId,...r.boundaryAdjustment.cuts.map(c=>c.cutGeometryId)]:[]),...(r.datedGeography?[r.datedGeography.outlineGeometryId,...r.datedGeography.trimGeometryIds]:[]),...(r.territorialIssues??[]).map(i=>i.geometryId)];
  const used=new Set(records.flatMap(geometryReferences));for(const id of geometries.keys())if(!used.has(id))geometries.delete(id);
  counts.uniqueGeometries = geometries.size;
  return {records,geometries,counts};
}


// A single independently dated external outline; never an unrestricted historical import.
export const derbent1897=Object.freeze({year:1897,sourceIndex:12145,sourceFrom:1895,sourceTo:1897,base:'acdde8d7eb8d16da2b3a6c911b956b6d3d58ad03fb9509b51271580d633d276c',outline:'4849dc0c234c05a2f2f616e12772172b46dee90b8d80c4d95d6e0306f496926b',mask:'bcd51024bcb9f962cdbfd1ed205a6a347d5649515bd11f9434f1a353ebdd45bd',union:'2ef723d146894d28815b3cecee3aca089be5cec17668a6f9ce78094c32ca8829',artifact:'f47176e81ccb6fff9a853605787440bf6a33ce30461ca998a8fdaa4c84d684a4',doi:'https://doi.org/10.11588/DATA/10064',license:'CC-BY-4.0',layer:'1897RussianEmpire',fid:84});
export function applyDerbent1897ExternalSupplement(records,geometries,rawFeature,artifact=fs.readFileSync(new URL('../docs/historical-atlas-russia-derbent-1897-candidate-20261230.geojson',import.meta.url))){
 const d=derbent1897,year=d.year,pol=g=>g.type==='Polygon'?[g.coordinates]:g.coordinates;
 const area=multi=>multi.reduce((s,p)=>s+p.reduce((a,r,i)=>{const v=Math.abs(r.slice(0,-1).reduce((u,[x,y],k)=>u+x*r[k+1][1]-r[k+1][0]*y,0)/2);return a+(i===0?v:-v)},0),0);
 const hash=g=>sha256(JSON.stringify(g));
 const bbox=g=>{const out=[Infinity,Infinity,-Infinity,-Infinity];for(const p of pol(g))for(const r of p)for(const [x,y] of r){out[0]=Math.min(out[0],x);out[1]=Math.min(out[1],y);out[2]=Math.max(out[2],x);out[3]=Math.max(out[3],y);}return out;};const meets=(a,b)=>a[0]<=b[2]&&b[0]<=a[2]&&a[1]<=b[3]&&b[1]<=a[3];
 assert.equal(sha256(artifact),d.artifact,'external artifact SHA');const doc=JSON.parse(artifact);assert.equal(doc.type,'FeatureCollection');assert.equal(doc.features.length,2);
 const [external,externalMask]=doc.features, meta={year,sourceDoi:d.doi,sourceLicense:d.license,sourceLayer:d.layer,sourceFID:d.fid,sourceNameEng:'Dagestanskaya oblast',sourceNameRu:'Дагестанская область',sourceCRS:'EPSG:4326',status:'not-applied'};
 assert.deepEqual(external.properties,{...meta,kind:'external-historical-administrative-witness'});assert.deepEqual(externalMask.properties,{...meta,kind:'dry-historical-missing-coverage-candidate',baselineSourceIndex:d.sourceIndex,baselineGeometryId:d.base});
 const p=rawFeature.properties;assert.ok(p.Name==='Russian Empire'&&p.Wikidata==='Q34266'&&p.Type==='POLITY'&&!p.Components&&!p.MemberOf&&p.FromYear===d.sourceFrom&&p.ToYear===d.sourceTo);assert.equal(hash(rawFeature.geometry),d.base,'raw base hash');
 const at=records.filter(r=>r.sourceIndex===d.sourceIndex&&r.from<=year&&r.to>=year&&r.role==='polity');assert.equal(at.length,1);const r=at[0];
 assert.ok(r.from===d.sourceFrom&&r.to===d.sourceTo&&r.sourceFrom===d.sourceFrom&&r.sourceTo===d.sourceTo&&r.sourceName==='Russian Empire'&&r.sourceWikidata==='Q34266'&&r.name==='Russian Empire'&&r.geometryStatus==='candidate'&&r.nameStatus==='candidate'&&!r.sourceGeometryId&&!r.geometryRepair&&!r.externalGeography&&!r.datedGeography&&!r.mapPartition&&!r.modernCoastline&&!r.boundaryAdjustment&&!r.historicalSupplement&&!r.geometryParts&&!r.territorialIssues?.length);assert.equal(r.geometryId,d.base,'wrong base record');
 const orig=geometries.get(d.base);assert.ok(orig);assert.equal(hash(orig),d.base);assert.deepEqual(orig,rawFeature.geometry);
 const outline={type:external.geometry.type,coordinates:external.geometry.coordinates},encodedMask={type:externalMask.geometry.type,coordinates:externalMask.geometry.coordinates};validateGeometry(outline);validateGeometry(encodedMask);assert.equal(hash(outline),d.outline);
 const mask={type:'MultiPolygon',coordinates:partitionHistoricalGeometry(pol(outline),[pol(orig)])};validateGeometry(mask);assert.equal(hash(mask),d.mask);assert.equal(mask.coordinates.length,1);assert.ok(Math.abs(area(pol(mask))-.2376948557792332)<1e-10);
 assert.ok(area(partitionHistoricalGeometry(pol(mask),[pol(encodedMask)]))+area(partitionHistoricalGeometry(pol(encodedMask),[pol(mask)]))<1e-10,'pinned GEOS mask differs');
 assert.equal(area(polygonClipping.intersection(pol(orig),pol(mask))),0);assert.equal(area(partitionHistoricalGeometry(pol(mask),[pol(outline)])),0);
 const maskBox=bbox(mask);for(const t of records){if(t===r||t.role!=='polity'||t.geometryStatus!=='candidate'||t.from>year||t.to<year)continue;const peer=geometries.get(t.geometryId);assert.ok(peer);if(meets(maskBox,bbox(peer)))assert.equal(area(polygonClipping.intersection(pol(mask),pol(peer))),0,'third-owner overlap '+t.sourceIndex);}
 const union={type:'MultiPolygon',coordinates:polygonClipping.union(pol(orig),pol(mask))};validateGeometry(union);assert.equal(hash(union),d.union);assert.ok(Math.abs(area(pol(union))-area(pol(orig))-area(pol(mask)))<1e-9);assert.equal(area(partitionHistoricalGeometry(pol(orig),[pol(union)])),0);assert.equal(area(partitionHistoricalGeometry(pol(outline),[pol(union)])),0);assert.equal(area(partitionHistoricalGeometry(partitionHistoricalGeometry(pol(union),[pol(orig)]),[pol(mask)])),0);
 for(const q of [[48.29,42.06],[48.27417,42.05306]])assert.ok(capitalInsideCountry(q,mask)&&!capitalInsideCountry(q,orig)&&capitalInsideCountry(q,union));assert.ok(!capitalInsideCountry([49,42.3],mask)&&!capitalInsideCountry([47.12,42.82],mask));
 const historicalSupplement={kind:'dated-external-missing-coverage',referenceYear:year,baseGeometryId:d.base,outlineGeometryId:d.outline,addedGeometryId:d.mask,artifactSha256:d.artifact,sourceDoi:d.doi,sourceLicense:d.license,sourceLayer:d.layer,sourceFID:d.fid};
 const corrected={...r,id:identity('revision',r.sourceIndex,r.sourceFrom,r.sourceTo,d.union,year,year,r.name),from:year,to:year,geometryId:d.union,sourceGeometryId:d.base,geometryRepair:'reviewed-dated-external-supplement',historicalSupplement,review:{reason:[r.review?.reason,'The existing 1897 imperial candidate omits coastal Dagestan including Derbent. Add only its uncovered part from the independently dated HeiDATA administrative GIS; this generalized supplement is not a surveyed historical coastline or a claim about other years.'].filter(Boolean).join(' '),reasonRu:[r.review?.reasonRu,'Контур 1897 г. пропускает прибрежную часть Дагестанской области, включая Дербент. Добавлена только непокрытая часть по независимой датированной административной карте HeiDATA. Это генерализованный кандидат, не точная историческая береговая линия и не перенос на соседние годы.'].filter(Boolean).join(' '),sources:[...new Set([...(r.review?.sources??[]),d.doi,'https://www.prlib.ru/item/436597','https://www.prlib.ru/item/436268','https://whc.unesco.org/en/list/1070/'])]}};
 const prior={...r,id:identity('revision',r.sourceIndex,r.sourceFrom,r.sourceTo,r.geometryId,r.from,year-1,r.name),to:year-1};
 geometries.set(d.outline,outline);geometries.set(d.mask,mask);geometries.set(d.union,union);records.splice(records.indexOf(r),1,prior,corrected);return corrected;
}

// Recover independently verified modern ISLAND land parts without treating
// today's coastline as a measured historical border. Replace *only* the
// archived, pinned political geometry in 1994–2024; preserve older years.
// Natural Earth omits some minor islets. Retain disjoint source islets inside
// the country's bounded island cluster, but never borrow a foreign territory.
export function applyReviewedModernIslandGeographies(records,geometries,policy=modernIslandGeography){
 assert.equal(policy.schemaVersion,1);
 assert.equal(policy.source.sha256,independentIslands.source.sha256);
 assert.equal(policy.entries.length,8);
 const polys=g=>g.type==='Polygon'?[g.coordinates]:g.coordinates;
 const bbox=p=>{let x=Infinity,y=Infinity,X=-Infinity,Y=-Infinity;
  for(const ring of p)for(const [lon,lat] of ring){x=Math.min(x,lon);y=Math.min(y,lat);X=Math.max(X,lon);Y=Math.max(Y,lat);}
  return [x,y,X,Y];};
 const overlaps=(a,b)=>a[0]<=b[2]&&a[1]<=b[3]&&b[0]<=a[2]&&b[1]<=a[3];
 const tally=[];
 for(const d of policy.entries){
  // A verified physical change makes this outline useful for comparison only.
  if(d.holdSources?.length)continue;
  assert.equal(d.snapshots.length,3);
  const raw=geometries.get(d.originalGeometryId);
  assert.ok(raw,'Pinned original coastlines unavailable: '+d.iso);
  assert.equal(sha256(JSON.stringify(d.geometry)),d.geometrySha256,'Pinned Natural Earth island geometry changed: '+d.iso);
  const main=polys(d.geometry);assert.equal(main.length,d.parts);
  validateGeometry(d.geometry);
  for(const m of d.minorIslandEvidence??[]){
   const part=main.find(p=>sha256(JSON.stringify(p))===m.partSha256);
   assert.ok(part,'Missing pinned minor island '+d.iso+'/'+m.name);
   assert.ok(capitalInsideCountry(m.landmark,{type:'Polygon',coordinates:part}),'Minor island landmark outside pinned part '+m.name);
   // A physical island must not be silently assigned twice across polities.
   const partBox=bbox(part);
   for(const other of records){
    if(other.role!=='polity'||other.geometryStatus!=='candidate'||(other.name===d.name&&other.geometryId===d.originalGeometryId)||other.to<policy.from||other.from>policy.to)continue;
    const otherGeometry=geometries.get(other.geometryId);assert.ok(otherGeometry,'Missing competing geometry');
    if(polys(otherGeometry).some(p=>overlaps(partBox,bbox(p))&&polygonClipping.intersection(part,p).length))
     throw new Error('Minor island overlaps a competing polity; historical review required: '+d.iso+'/'+m.name+'/'+other.name);
   }
  }
  for(const [name,lon,lat] of d.landmarks)
   assert.ok(capitalInsideCountry([lon,lat],d.geometry),'Absent verified island '+d.iso+'/'+name);
  // Do not truncate e.g. Comino, Petite Martinique or Mayreau solely because
  // the 1:10m national dataset is too coarse to represent them.
  const boxes=main.map(bbox);
  const cluster=[Math.min(...boxes.map(b=>b[0]))-.1,Math.min(...boxes.map(b=>b[1]))-.1,
   Math.max(...boxes.map(b=>b[2]))+.1,Math.max(...boxes.map(b=>b[3]))+.1];
  const legacyExtras=polys(raw).filter(p=>{
   const b=bbox(p);
   const allowed=[...(d.legacyIslandBoxesOnly?[]:[cluster]),...(d.legacyIslandBoxes??[])];
   return allowed.some(box=>b[0]>=box[0]&&b[1]>=box[1]&&b[2]<=box[2]&&b[3]<=box[3])&&!main.some((n,i)=>overlaps(b,boxes[i])&&polygonClipping.intersection(p,n).length);
  });
  const repaired={type:'MultiPolygon',coordinates:[...main,...legacyExtras]};
  validateGeometry(repaired);
  const newId=sha256(JSON.stringify(repaired));
  assert.notEqual(newId,d.originalGeometryId,'Modern coastline replacement was a no-op '+d.iso);
  for(const s of d.snapshots){
   assert.equal(s.candidateGeometryId,d.originalGeometryId);
   const active=records.filter(r=>r.role==='polity'&&r.geometryStatus==='candidate'&&r.name===d.name&&r.geometryId===d.originalGeometryId&&r.from<=s.year&&r.to>=s.year);
   assert.equal(active.length,1,'Archive source anchor drift '+d.iso+'/'+s.year);
  }
  geometries.set(newId,repaired);
  let revisions=0,years=0;
  for(let i=0;i<records.length;i++){
   const r=records[i];if(r.role!=='polity'||r.geometryStatus!=='candidate'||r.name!==d.name||
      r.geometryId!==d.originalGeometryId||r.to<policy.from||r.from>policy.to)continue;
   assert.ok(!r.mapPartition&&!r.boundaryAdjustment&&!r.datedGeography&&!(r.territorialIssues?.length),
      'Modern island geometry has an unresolved existing partition '+d.iso+'/'+r.from);
   const start=Math.max(policy.from,r.from),end=Math.min(policy.to,r.to);
   const repairedRecord={...r,id:identity('reviewed-modern-island-outline',r.id,d.iso,start,end,newId),
    from:start,to:end,geometryId:newId,geometryRepair:'reviewed-modern-island-outline',
    sourceGeometryId:r.sourceGeometryId??d.originalGeometryId,
    modernCoastline:{iso:d.iso,neId:d.neId,datasetHash:policy.source.sha256,url:policy.source.url,
     keptDisjointSourceIslands:legacyExtras.length},
    review:{reason:[r.review?.reason,'Modern Natural Earth generalized island geometry supersedes the mismatched archived outline; tiny islands and dated historical coastlines require separate validation.'].filter(Boolean).join(' '),
     reasonRu:[r.review?.reasonRu,'Исторически устойчивые острова страны уточнены по современной генерализованной геометрии Natural Earth. Это не датированная береговая съёмка; '+d.limitations].filter(Boolean).join(' '),
     sources:[...new Set([...(r.review?.sources??[]),d.sourceUrl,...(d.extraSources??[]),policy.source.url])]}};
   const inserts=[];
   if(r.from<start)inserts.push({...r,id:identity('before-modern-outline',r.id,start),to:start-1});
   inserts.push(repairedRecord);
   if(r.to>end)inserts.push({...r,id:identity('after-modern-outline',r.id,end),from:end+1});
   records.splice(i,1,...inserts);i+=inserts.length-1;
   revisions++;years+=end-start+1;
  }
  assert.ok(revisions>0&&years>=17,'No useful modern island source correction '+d.iso);
  tally.push({iso:d.iso,revisions,years,modernPolygons:main.length,retainedLegacyIslets:legacyExtras.length,newGeometryId:newId});
 }
 return tally;
}

/** Dated evidence for a state omitted from the independently accepted
 * geometries. This is NOT a polygon and must never be converted to one.
 * Separate pure logic allows testing dates without rebuilding 5,424 years.
 */
export function documentedStateCoverageGaps(year,polities,sourceIndexedReviews){
  if(!sourceIndexedReviews)return [];
  const marshall=independentIslands.states.find(s=>s.iso==='MHL');
  if(!marshall||year<marshall.recognitionFrom||year>=marshall.from||
     polities.some(r=>r.sourceWikidata===marshall.wikidata||
       /Marshall Islands/i.test(r.name)))return [];
  return [{name:'Marshall Islands',kind:'documented-state',date:'1986-10-21',
    source:'https://history.state.gov/countries/marshall-islands',
    reason:'Independent state recognized in 1986; no independently dated 1986–89 geometry has been accepted. A 1990 outline must not be backdated.',
    reasonRu:'Независимость признана в 1986 году, но для 1986–1989 годов нет самостоятельно принятой датированной карты островов. Поздний контур 1990 года не переносится на ранние годы.'}];
}

export function buildHistoricalTimeline(source, sourceHash, outDir) {
  const {records,geometries,counts} = normalizeHistoricalSource(source);
  const hasSourceIndexedReviews=source.features.length>REVIEWED_SOURCE_MIN_FEATURES;
  fs.mkdirSync(path.join(outDir,'packs'),{recursive:true});
  const blocks = [];
  function writeBlock(ordinal, end) {
    const from = historicalYearFromOrdinal(ordinal);
    const to = historicalYearFromOrdinal(end);
    const active = records.filter(r => r.from <= to && r.to >= from);
    const ids = [...new Set(active.flatMap(r=>[r.geometryId,...(r.mapPartition?[r.mapPartition.outlineGeometryId]:[]),...(r.historicalSupplement?[r.historicalSupplement.baseGeometryId,r.historicalSupplement.outlineGeometryId,r.historicalSupplement.addedGeometryId]:[]),...(r.boundaryAdjustment?[r.boundaryAdjustment.baseGeometryId,...r.boundaryAdjustment.cuts.map(c=>c.cutGeometryId)]:[]),...(r.datedGeography?[r.datedGeography.outlineGeometryId,...r.datedGeography.trimGeometryIds]:[]),...(r.territorialIssues??[]).map(i=>i.geometryId)]))].sort();
    const coverageGaps={};
    for(let year=Math.max(1960,from);year<=to;year++){
      const currentPolities=active.filter(r=>r.role==='polity'&&r.geometryStatus!=='rejected'&&r.from<=year&&r.to>=year);
      const gaps=referenceAdmissionWarnings(year,currentPolities.map(r=>r.name));
      gaps.push(...documentedStateCoverageGaps(year,currentPolities,hasSourceIndexedReviews));
      if(gaps.length)coverageGaps[year]=gaps;
    }
    const pack = {schema:HISTORY_SCHEMA,from,to,records:active,coverageGaps,geometries:Object.fromEntries(ids.map(id=>[id,geometries.get(id)]))};
    const bytes = Buffer.from(JSON.stringify(pack));
    const gzipBytes = gzipSync(bytes,{level:6}).length;
    if (gzipBytes > MAX_PACK_GZIP && ordinal < end) {
      const mid = Math.floor((ordinal + end) / 2);
      writeBlock(ordinal,mid);
      writeBlock(mid+1,end);
      return;
    }
    const digest = sha256(bytes), file = `packs/${digest}.json`;
    const block = {from,to,file,sha256:digest,bytes:bytes.length,gzipBytes};
    validateHistoricalPack(pack,block);
    fs.writeFileSync(path.join(outDir,file),bytes);
    blocks.push(block);
  }
  // Locality: nearby years share one pack; recent years need smaller blocks.
  // Algorithmically bisect dense blocks instead of forcing huge downloads.
  const endOrdinal = historicalYearOrdinal(HISTORY_LAST_YEAR);
  for (let ordinal = historicalYearOrdinal(HISTORY_FIRST_YEAR); ordinal <= endOrdinal;) {
    const size = historicalYearFromOrdinal(ordinal) >= 1900 ? 10 : 100;
    const end = Math.min(endOrdinal, ordinal + size - 1);
    writeBlock(ordinal,end);
    ordinal = end + 1;
  }
  const manifest = {schema:HISTORY_SCHEMA,from:HISTORY_FIRST_YEAR,to:HISTORY_LAST_YEAR,source:{...SOURCE,sha256:sourceHash},blocks,counts};
  validateHistoricalManifest(manifest);
  fs.writeFileSync(path.join(outDir,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [sourceFile,outDir] = process.argv.slice(2);
  assert.ok(sourceFile && outDir,'Usage: build-lektrus-historical-timeline.mjs SOURCE.geojson OUTPUT_DIR');
  const bytes = fs.readFileSync(sourceFile);
  assert.equal(sha256(bytes),PINNED_SOURCE_SHA256,'Source differs from the pinned historical release');
  const manifest = buildHistoricalTimeline(JSON.parse(bytes),PINNED_SOURCE_SHA256,outDir);
  console.log(JSON.stringify({counts:manifest.counts,blocks:manifest.blocks.length,bytes:manifest.blocks.reduce((n,b)=>n+b.bytes,0),gzipBytes:manifest.blocks.reduce((n,b)=>n+b.gzipBytes,0),maxPackGzip:Math.max(...manifest.blocks.map(b=>b.gzipBytes))}));
}
