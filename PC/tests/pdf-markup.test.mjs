import test from 'node:test';import assert from 'node:assert/strict';
import {PDFDocument,PDFName,PDFArray,PDFHexString,StandardFonts,degrees} from 'pdf-lib';
import {annotatePdf,validPdfMark,normalizedRectangle} from '../src/lib/pdf-markup.ts';
const mark=(patch={})=>({id:crypto.randomUUID(),page:1,kind:'ink',points:[[30,50],[100,70]],color:'#1655cc',width:3,...patch});
test('PDF marks reject invalid coordinates, page indices, colors and excessive paths',()=>{
 assert.ok(validPdfMark(mark(),2));
 for(const patch of [{page:0},{page:3},{width:NaN},{color:'url(javascript:1)'},{points:[[Infinity,0]]},{kind:'highlight',points:[[1,1]]},{points:Array(4097).fill([0,0])}])assert.equal(validPdfMark(mark(patch),2),false);
 assert.deepEqual(normalizedRectangle([10,20],[3,7]),[[3,7],[10,7],[3,20],[10,20]]);
});
test('ink and highlight are real PDF annotations and preserve pages, crop, rotation, text and form values',async()=>{
 const source=await PDFDocument.create();const page=source.addPage([600,800]);page.setCropBox(20,30,550,700);page.setRotation(degrees(90));
 page.drawText('Original selectable text',{x:50,y:600,font:await source.embedFont(StandardFonts.Helvetica),size:16});
 const form=source.getForm(),field=form.createTextField('existing');field.setText('preserved value');field.addToPage(page,{x:50,y:400,width:180,height:25});form.updateFieldAppearances();
 source.addPage([400,500]);const original=await source.save();
 const output=await annotatePdf(original,[mark(),mark({kind:'highlight',points:[[50,620],[220,620],[50,600],[220,600]],color:'#ffcc00'})]);
 const reopened=await PDFDocument.load(output);assert.equal(reopened.getPageCount(),2);assert.equal(reopened.getPage(0).getRotation().angle,90);assert.deepEqual(reopened.getPage(0).getCropBox(),{x:20,y:30,width:550,height:700});
 assert.equal(reopened.getForm().getTextField('existing').getText(),'preserved value');
 const annots=reopened.getPage(0).node.lookup(PDFName.of('Annots'),PDFArray);
 const subtypes=annots.asArray().map(ref=>reopened.context.lookup(ref).get(PDFName.of('Subtype')).toString());
 assert.deepEqual(subtypes,['/Widget','/Ink','/Highlight']);
 for(const ref of annots.asArray().slice(1)){const a=reopened.context.lookup(ref);assert.ok(a.get(PDFName.of('AP')));assert.equal(a.get(PDFName.of('F')).asNumber(),4);}
 const sourceAgain=await PDFDocument.load(original);assert.equal(sourceAgain.getPage(0).node.lookup(PDFName.of('Annots'),PDFArray).size(),1);
});
test('signature fields and malformed markup never produce an edited PDF',async()=>{
 const source=await PDFDocument.create();source.addPage();
 const signature=source.context.obj({FT:'Sig',T:PDFHexString.fromText('signature')});source.getForm().acroForm.addField(source.context.register(signature));
 await assert.rejects(annotatePdf(await source.save(),[mark()]),/서명/);
 const plain=await PDFDocument.create();plain.addPage();const bytes=await plain.save();
 await assert.rejects(annotatePdf(bytes,[]));await assert.rejects(annotatePdf(bytes,[mark({page:2})]));
});
