"""Pure proof tests for version-bound disjoint nested sticky writes."""
import unittest
from copy import deepcopy
from document_delta import DeltaHistory,apply_delta,expand_point_edits,item_map,independent_ink_keys
from sticky_disjoint_rebase import sticky_candidate_key,disjoint_sticky_candidate,ink_conflict_shape

P=lambda x,y:{'x':x,'y':y}
def stroke(i):return {'id':i,'kind':'pen','color':'#002244','weight':.01,'points':[P(.1,.2),P(.3,.4)]}
def card(i,x,marks,locked=False):return {'id':i,'kind':'sticky','createdBy':'teacher','x':x,'y':0,'width':200,'height':100,'text':'QA '+i,'locked':locked,'stickerInk':[stroke(m) for m in marks]}
def suffix(i,s):return {'items':{'point_edits':[{'id':i,'stroke_id':s,'count':2,'keep':2,'points':[P(.5,.6)]}]}}
def upsert(item):return {'items':{'upsert':[item]}}
def nested(doc,i):return item_map(doc['items'])[i]
def with_peer(base,other):
    current=apply_delta(base,other)
    q=DeltaHistory();q.remember('qa',101,expand_point_edits(base,other),wire_delta=other)
    return current,q.chain('qa',100,101,True,independent_draw=True)

class DisjointStickyTests(unittest.TestCase):
    def setUp(self):
        self.base={'version':1,'title':'QA','ink':[],'view':{'x':0},'items':[card('A',0,['a','historicA']),card('B',250,['b','historicB']),card('L',500,['l'],True)]}
        self.local=suffix('A','a');self.peer=suffix('B','b')
        self.current,self.chain=with_peer(self.base,self.peer)
    def decide(self,patch,gesture):return disjoint_sticky_candidate(patch,gesture,self.chain,self.current)
    def test_disjoint_suffix_and_single_append_exact(self):
        self.assertIsNone(independent_ink_keys(self.local,'a',ordered_erase=True))
        self.assertEqual(sticky_candidate_key(self.local,'a'),'A')
        before=deepcopy(self.current)
        appended=upsert({**nested(self.base,'A'),'stickerInk':[*nested(self.base,'A')['stickerInk'],stroke('new-a')]})
        for patch,gesture in ((self.local,'a'),(appended,'new-a')):
            accepted=self.decide({**patch,'set':{'view':{'x':-20},'preview':'old'}},gesture)
            self.assertEqual(accepted,patch)
            result=apply_delta(self.current,accepted)
            self.assertEqual(result,apply_delta(apply_delta(self.base,patch),self.peer))
            self.assertEqual(nested(result,'L'),nested(before,'L'))
            self.assertEqual(nested(result,'B'),nested(before,'B'))
        self.assertEqual(self.current,before)
    def test_first_mark_on_absent_sticker_ink_is_disjoint_only(self):
        # The normal board parser omits stickerInk on an untouched card.
        old=nested(self.current,'A')
        old.pop('stickerInk')
        mark=stroke('first')
        patch=upsert({**old,'stickerInk':[mark]})
        before=deepcopy(self.current)
        detail={}
        accepted=disjoint_sticky_candidate(patch,'first',self.chain,self.current,detail)
        self.assertEqual(accepted,patch)
        self.assertEqual(detail,{})
        result=apply_delta(self.current,accepted)
        self.assertEqual(nested(result,'A'),{**old,'stickerInk':[mark]})
        self.assertEqual(nested(result,'B'),nested(before,'B'))
        self.assertEqual(self.current,before)
        self.assertNotIn('stickerInk',old)
        self.assertIsNone(self.decide(suffix('A','first'),'first'))
        # No widening for explicit null, malformed, duplicate or wrong target,
        # forged fields, locked card or same-card committed edits.
        for invalid in (None,False,{},'bad',[{}],[stroke('x'),stroke('x')]):
            old['stickerInk']=invalid
            self.assertIsNone(self.decide(patch,'first'),invalid)
        old.pop('stickerInk')
        for bad,gesture in ((upsert({**old,'id':'missing','stickerInk':[mark]}),'first'),
                            (upsert({**old,'stickerInk':[mark,mark]}),'first'),
                            (upsert({**old,'text':'forged','stickerInk':[mark]}),'first'),
                            (patch,'wrong')):
            self.assertIsNone(self.decide(bad,gesture))
        old['locked']=True
        self.assertIsNone(self.decide(upsert({**old,'stickerInk':[mark]}),'first'))
        old['locked']=False
        self.assertIsNone(disjoint_sticky_candidate(patch,'first',[patch],self.current))

    def test_target_changed_and_incomplete_history_fail_closed(self):
        for peer in (suffix('A','a'),suffix('A','historicA'),upsert({**nested(self.base,'A'),'x':25}),
                     {'items':{'remove':['A']}},upsert({**nested(self.base,'A'),'locked':True}),
                     {'set':{'title':'new title'}},{'items':{'order':['B','A','L']}}):
            current,chain=with_peer(self.base,peer)
            self.assertIsNone(disjoint_sticky_candidate(self.local,'a',chain,current),peer)
        for history in (None,[],[{'unknown':True}],[{'items':{'unknown':True}}]):
            self.assertIsNone(disjoint_sticky_candidate(self.local,'a',history,self.current))
    def test_no_lock_identity_metadata_removal_or_geometry_bypass(self):
        a=nested(self.base,'A');append=[*a['stickerInk'],stroke('n')]
        for patch,gesture in ((self.local,'wrong'),(suffix('L','l'),'l'),(suffix('A','missing'),'missing'),
                  (suffix('missing','a'),'a'),(upsert({**a,'stickerInk':[]}),'erase:local'),
                  (upsert({**a,'text':'bad','stickerInk':append}),'n'),
                  (upsert({**a,'x':55,'stickerInk':append}),'n'),
                  (upsert({**a,'createdBy':'guest','stickerInk':append}),'n'),
                  (upsert({**a,'stickerInk':[stroke('x'),stroke('y'),stroke('n')]}),'n'),
                  (upsert({**a,'stickerInk':[*a['stickerInk'],stroke('a')]}),'a'),
                  ({**self.local,'set':{'title':'bad'}},'a')):
            self.assertIsNone(self.decide(patch,gesture),patch)
        for change in ({'geometry':{'x':0}},{'count':4},{'points':[P(float('nan'),0)]}):
            invalid=deepcopy(self.local); invalid['items']['point_edits'][0].update(change)
            self.assertIsNone(self.decide(invalid,'a'))

    def test_append_type_strict_and_authoritative_reconstruction(self):
        # Valid numeric JSON values compare semantically, but actual canonical
        # old metadata and ink survive (Python bool/int equality is unsafe).
        old=nested(self.current,'A')
        old['opacity']=1
        old['stickerInk'][0]['points'][0]['x']=1
        old['stickerInk'][0]['legacy_note']={'old':True,'nested':[0,False]}
        proposed=deepcopy(old)
        proposed['opacity']=1.0
        proposed['stickerInk'][0]['points'][0]['x']=1.0
        proposed['stickerInk'].append(stroke('safe'))
        result=self.decide(upsert(proposed),'safe')
        self.assertIsNotNone(result)
        saved=result['items']['upsert'][0]
        self.assertIs(type(saved['opacity']),int)
        self.assertIs(type(saved['stickerInk'][0]['points'][0]['x']),int)
        self.assertIs(saved['stickerInk'][0],old['stickerInk'][0])
        self.assertEqual(saved['stickerInk'][:-1],old['stickerInk'])
        self.assertEqual(saved['stickerInk'][-1],proposed['stickerInk'][-1])
        for mutate in (
            lambda c: c.update(locked=0),
            lambda c: c.update(opacity=True),
            lambda c: c['stickerInk'][0]['points'][0].update(x=True),
            lambda c: c['stickerInk'][0]['legacy_note'].update(old=1),
            lambda c: c['stickerInk'][0]['legacy_note']['nested'].__setitem__(1,0),
            lambda c: c['stickerInk'][0].update(weight=.02),
            lambda c: c['stickerInk'].reverse(),
        ):
            bad=deepcopy(proposed); mutate(bad)
            self.assertIsNone(self.decide(upsert(bad),'safe'),bad)

    def test_new_mark_validate_exact_native_geometry_only(self):
        a=nested(self.current,'A')
        # An arbitrary old legacy style is not rewritten or revalidated.
        a['stickerInk'][0]['color']='legacy-colour'
        a['stickerInk'][0]['legacy_data']=['x',None,4]
        good=stroke('safe');good['points']=[P(-.2,1.3)]
        self.assertIsNotNone(self.decide(upsert({**a,'stickerInk':[*a['stickerInk'],good]}),'safe'))
        for corrupt in (
            {'points':[]},{'points':[{'x':'bogus'}]},{'points':[P(True,0)]},
            {'points':[P(float('inf'),0)]},{'points':[P(1e9,0)]},
            {'points':[P(9000000,0)]},{'points':[{'x':0,'y':0,'z':1}]},
            {'points':[P(0,0)]*500001},
            {'weight':True},{'weight':0},{'weight':-0.01},{'weight':float('nan')},
            {'weight':1e8},{'weight':".01"},{'color':'bad'},{'extra':True},
            {'id':'unsafe:id'}, {'kind':'shape'},
        ):
            bad={**good,**corrupt};
            self.assertIsNone(self.decide(upsert({**a,'stickerInk':[*a['stickerInk'],bad]}),bad['id']),str(corrupt)[:90])


class StickyConflictDiagnosticsTests(DisjointStickyTests):
    def test_metadata_only_shape_and_reason(self):
        a=nested(self.current,'A')
        # A mixed batch is deliberately not newly authorized.
        mixed={"items":{"upsert":[a,{"id":"local-private","kind":"pen","points":[{"x":1234,"y":5678}]}],"order":["private-a"]},"set":{"title":"private-title"}}
        shape=ink_conflict_shape(mixed,"local-private")
        self.assertEqual(shape,{"upserts":2,"sticky":1,"pen":1,"marker":0,"other":0,"point_edits":0,"nested_edits":0,"removes":0,"order":True,"metadata":True,"erase":False,"matching_top_level":True,"matching_sticky_mark":False,"matching_nested":False})
        self.assertEqual(set(type(v) for v in shape.values()),{int,bool})
        self.assertIsNone(self.decide(mixed,'local-private'))
        self.assertEqual(ink_conflict_shape({"items":{"upsert":[{"kind":["malformed"]},None],"point_edits":[None]}},"private")["other"],2)
        detail={}
        geometry=deepcopy(self.local);geometry["items"]["point_edits"][0]["count"]=999
        self.assertIsNone(disjoint_sticky_candidate(geometry,'a',self.chain,self.current,detail))
        self.assertEqual(detail,{"sticky_rebase_reason":"patch_validation"})
        detail={}
        self.assertIsNone(disjoint_sticky_candidate(upsert(a),'a',self.chain,self.current,detail))
        self.assertEqual(detail,{"sticky_rebase_reason":"append_count"})
        detail={}
        self.assertIsNotNone(disjoint_sticky_candidate(self.local,'a',self.chain,self.current,detail))
        self.assertEqual(detail,{})
