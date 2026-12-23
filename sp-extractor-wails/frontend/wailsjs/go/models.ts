export namespace compare {
	
	export class Row {
	    kind: string;
	    aLine: number;
	    bLine: number;
	    a: string;
	    b: string;
	
	    static createFrom(source: any = {}) {
	        return new Row(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.kind = source["kind"];
	        this.aLine = source["aLine"];
	        this.bLine = source["bLine"];
	        this.a = source["a"];
	        this.b = source["b"];
	    }
	}
	export class Diff {
	    rows: Row[];
	    added: number;
	    removed: number;
	    changed: number;
	    same: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Diff(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.rows = this.convertValues(source["rows"], Row);
	        this.added = source["added"];
	        this.removed = source["removed"];
	        this.changed = source["changed"];
	        this.same = source["same"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class Item {
	    type: string;
	    schema: string;
	    name: string;
	    parentName: string;
	    status: string;
	
	    static createFrom(source: any = {}) {
	        return new Item(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.type = source["type"];
	        this.schema = source["schema"];
	        this.name = source["name"];
	        this.parentName = source["parentName"];
	        this.status = source["status"];
	    }
	}
	export class Options {
	    ignoreWhitespace: boolean;
	    ignoreCase: boolean;
	    ignoreComments: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Options(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.ignoreWhitespace = source["ignoreWhitespace"];
	        this.ignoreCase = source["ignoreCase"];
	        this.ignoreComments = source["ignoreComments"];
	    }
	}
	export class Summary {
	    same: number;
	    different: number;
	    onlySource: number;
	    onlyTarget: number;
	
	    static createFrom(source: any = {}) {
	        return new Summary(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.same = source["same"];
	        this.different = source["different"];
	        this.onlySource = source["onlySource"];
	        this.onlyTarget = source["onlyTarget"];
	    }
	}
	export class Result {
	    items: Item[];
	    summary: Summary;
	
	    static createFrom(source: any = {}) {
	        return new Result(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.items = this.convertValues(source["items"], Item);
	        this.summary = this.convertValues(source["summary"], Summary);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	
	export class SyncOptions {
	    includeDrops: boolean;
	
	    static createFrom(source: any = {}) {
	        return new SyncOptions(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.includeDrops = source["includeDrops"];
	    }
	}
	export class TableChange {
	    area: string;
	    name: string;
	    status: string;
	    source: string;
	    target: string;
	
	    static createFrom(source: any = {}) {
	        return new TableChange(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.area = source["area"];
	        this.name = source["name"];
	        this.status = source["status"];
	        this.source = source["source"];
	        this.target = source["target"];
	    }
	}

}

export namespace config {
	
	export class AutoCompleteItem {
	    id: string;
	    code: string;
	    query: string;
	    seleccionar: boolean;
	
	    static createFrom(source: any = {}) {
	        return new AutoCompleteItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.code = source["code"];
	        this.query = source["query"];
	        this.seleccionar = source["seleccionar"];
	    }
	}
	export class SavedConnection {
	    name?: string;
	    dbType: string;
	    host: string;
	    port: string;
	    dbName: string;
	    user: string;
	    passwordBase64: string;
	    rememberPassword: boolean;
	    lastUsed: number;
	
	    static createFrom(source: any = {}) {
	        return new SavedConnection(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.dbType = source["dbType"];
	        this.host = source["host"];
	        this.port = source["port"];
	        this.dbName = source["dbName"];
	        this.user = source["user"];
	        this.passwordBase64 = source["passwordBase64"];
	        this.rememberPassword = source["rememberPassword"];
	        this.lastUsed = source["lastUsed"];
	    }
	}

}

export namespace db {
	
	export class ConnInfo {
	    name?: string;
	    dbType: string;
	    host: string;
	    port: string;
	    dbName: string;
	    user: string;
	    password: string;
	
	    static createFrom(source: any = {}) {
	        return new ConnInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.dbType = source["dbType"];
	        this.host = source["host"];
	        this.port = source["port"];
	        this.dbName = source["dbName"];
	        this.user = source["user"];
	        this.password = source["password"];
	    }
	}
	export class DbObject {
	    type: string;
	    schema: string;
	    parentName: string;
	    name: string;
	    definition?: string;
	    routineId?: string;
	    routineKind?: string;
	    routineSignature?: string;
	
	    static createFrom(source: any = {}) {
	        return new DbObject(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.type = source["type"];
	        this.schema = source["schema"];
	        this.parentName = source["parentName"];
	        this.name = source["name"];
	        this.definition = source["definition"];
	        this.routineId = source["routineId"];
	        this.routineKind = source["routineKind"];
	        this.routineSignature = source["routineSignature"];
	    }
	}
	export class ForeignKey {
	    name: string;
	    fromSchema: string;
	    fromTable: string;
	    fromColumn: string;
	    toSchema: string;
	    toTable: string;
	    toColumn: string;
	
	    static createFrom(source: any = {}) {
	        return new ForeignKey(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.fromSchema = source["fromSchema"];
	        this.fromTable = source["fromTable"];
	        this.fromColumn = source["fromColumn"];
	        this.toSchema = source["toSchema"];
	        this.toTable = source["toTable"];
	        this.toColumn = source["toColumn"];
	    }
	}
	export class TableColumn {
	    name: string;
	    dataType: string;
	    nullable: boolean;
	    primaryKey: boolean;
	
	    static createFrom(source: any = {}) {
	        return new TableColumn(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.dataType = source["dataType"];
	        this.nullable = source["nullable"];
	        this.primaryKey = source["primaryKey"];
	    }
	}
	export class SchemaTable {
	    schema: string;
	    name: string;
	    columns: TableColumn[];
	
	    static createFrom(source: any = {}) {
	        return new SchemaTable(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.schema = source["schema"];
	        this.name = source["name"];
	        this.columns = this.convertValues(source["columns"], TableColumn);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SchemaModel {
	    tables: SchemaTable[];
	    edges: ForeignKey[];
	
	    static createFrom(source: any = {}) {
	        return new SchemaModel(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.tables = this.convertValues(source["tables"], SchemaTable);
	        this.edges = this.convertValues(source["edges"], ForeignKey);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	
	export class TableScript {
	    id: string;
	    label: string;
	    sql: string;
	
	    static createFrom(source: any = {}) {
	        return new TableScript(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.label = source["label"];
	        this.sql = source["sql"];
	    }
	}

}

export namespace debug {
	
	export class Arg {
	    name: string;
	    value: string;
	    isNull: boolean;
	    useDefault: boolean;
	    output: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Arg(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.value = source["value"];
	        this.isNull = source["isNull"];
	        this.useDefault = source["useDefault"];
	        this.output = source["output"];
	    }
	}
	export class ColChange {
	    column: string;
	    before?: string;
	    after?: string;
	
	    static createFrom(source: any = {}) {
	        return new ColChange(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.column = source["column"];
	        this.before = source["before"];
	        this.after = source["after"];
	    }
	}
	export class RowUpdate {
	    key: string;
	    changes: ColChange[];
	
	    static createFrom(source: any = {}) {
	        return new RowUpdate(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.key = source["key"];
	        this.changes = this.convertValues(source["changes"], ColChange);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class DataChange {
	    table: string;
	    columns: string[];
	    primaryKey: string[];
	    inserted: string[][];
	    deleted: string[][];
	    updated: RowUpdate[];
	    insertedCount: number;
	    deletedCount: number;
	    updatedCount: number;
	    rowsBefore: number;
	    rowsAfter: number;
	    skippedColumns: string[];
	    skipped: string;
	
	    static createFrom(source: any = {}) {
	        return new DataChange(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.table = source["table"];
	        this.columns = source["columns"];
	        this.primaryKey = source["primaryKey"];
	        this.inserted = source["inserted"];
	        this.deleted = source["deleted"];
	        this.updated = this.convertValues(source["updated"], RowUpdate);
	        this.insertedCount = source["insertedCount"];
	        this.deletedCount = source["deletedCount"];
	        this.updatedCount = source["updatedCount"];
	        this.rowsBefore = source["rowsBefore"];
	        this.rowsAfter = source["rowsAfter"];
	        this.skippedColumns = source["skippedColumns"];
	        this.skipped = source["skipped"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class Message {
	    kind: string;
	    text: string;
	    number: number;
	    line: number;
	    proc: string;
	
	    static createFrom(source: any = {}) {
	        return new Message(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.kind = source["kind"];
	        this.text = source["text"];
	        this.number = source["number"];
	        this.line = source["line"];
	        this.proc = source["proc"];
	    }
	}
	export class NameValue {
	    name: string;
	    value?: string;
	
	    static createFrom(source: any = {}) {
	        return new NameValue(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.value = source["value"];
	    }
	}
	export class Param {
	    name: string;
	    type: string;
	    isOutput: boolean;
	    hasDefault: boolean;
	    unsupported: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Param(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.type = source["type"];
	        this.isOutput = source["isOutput"];
	        this.hasDefault = source["hasDefault"];
	        this.unsupported = source["unsupported"];
	    }
	}
	export class ParamInput {
	    name: string;
	    value: string;
	    isNull: boolean;
	    useDefault: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ParamInput(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.value = source["value"];
	        this.isNull = source["isNull"];
	        this.useDefault = source["useDefault"];
	    }
	}
	export class Prefill {
	    schema: string;
	    name: string;
	    args: Arg[];
	    parsed: boolean;
	    candidates: string[];
	
	    static createFrom(source: any = {}) {
	        return new Prefill(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.schema = source["schema"];
	        this.name = source["name"];
	        this.args = this.convertValues(source["args"], Arg);
	        this.parsed = source["parsed"];
	        this.candidates = source["candidates"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class Request {
	    schema: string;
	    name: string;
	    params: ParamInput[];
	    rollback: boolean;
	    maxRows: number;
	    trackData: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Request(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.schema = source["schema"];
	        this.name = source["name"];
	        this.params = this.convertValues(source["params"], ParamInput);
	        this.rollback = source["rollback"];
	        this.maxRows = source["maxRows"];
	        this.trackData = source["trackData"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ResultSet {
	    columns: string[];
	    types: string[];
	    rows: string[][];
	    truncated: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ResultSet(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.columns = source["columns"];
	        this.types = source["types"];
	        this.rows = source["rows"];
	        this.truncated = source["truncated"];
	    }
	}
	export class Source {
	    key: string;
	    name: string;
	    text: string;
	
	    static createFrom(source: any = {}) {
	        return new Source(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.key = source["key"];
	        this.name = source["name"];
	        this.text = source["text"];
	    }
	}
	export class Step {
	    seq: number;
	    kind: string;
	    object: string;
	    sourceKey: string;
	    level: number;
	    line: number;
	    endLine: number;
	    text: string;
	    durationUs: number;
	    cpuUs: number;
	    reads: number;
	    writes: number;
	    rows: number;
	    count: number;
	    branch: string;
	    note: string;
	    errorNumber: number;
	    severity: number;
	    children: Step[];
	
	    static createFrom(source: any = {}) {
	        return new Step(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.seq = source["seq"];
	        this.kind = source["kind"];
	        this.object = source["object"];
	        this.sourceKey = source["sourceKey"];
	        this.level = source["level"];
	        this.line = source["line"];
	        this.endLine = source["endLine"];
	        this.text = source["text"];
	        this.durationUs = source["durationUs"];
	        this.cpuUs = source["cpuUs"];
	        this.reads = source["reads"];
	        this.writes = source["writes"];
	        this.rows = source["rows"];
	        this.count = source["count"];
	        this.branch = source["branch"];
	        this.note = source["note"];
	        this.errorNumber = source["errorNumber"];
	        this.severity = source["severity"];
	        this.children = this.convertValues(source["children"], Step);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class Result {
	    steps: Step[];
	    sources: Source[];
	    sets: ResultSet[];
	    messages: Message[];
	    returnValue?: string;
	    outputs: NameValue[];
	    changes: DataChange[];
	    failed: boolean;
	    rolledBack: boolean;
	    durationMs: number;
	    stepCount: number;
	    notes: string[];
	    batch: string;
	
	    static createFrom(source: any = {}) {
	        return new Result(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.steps = this.convertValues(source["steps"], Step);
	        this.sources = this.convertValues(source["sources"], Source);
	        this.sets = this.convertValues(source["sets"], ResultSet);
	        this.messages = this.convertValues(source["messages"], Message);
	        this.returnValue = source["returnValue"];
	        this.outputs = this.convertValues(source["outputs"], NameValue);
	        this.changes = this.convertValues(source["changes"], DataChange);
	        this.failed = source["failed"];
	        this.rolledBack = source["rolledBack"];
	        this.durationMs = source["durationMs"];
	        this.stepCount = source["stepCount"];
	        this.notes = source["notes"];
	        this.batch = source["batch"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	
	

}

export namespace gridedit {
	
	export class CellValue {
	    column: string;
	    value?: string;
	
	    static createFrom(source: any = {}) {
	        return new CellValue(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.column = source["column"];
	        this.value = source["value"];
	    }
	}
	export class RowUpdate {
	    rowIndex: number;
	    keys: CellValue[];
	    changes: CellValue[];
	
	    static createFrom(source: any = {}) {
	        return new RowUpdate(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.rowIndex = source["rowIndex"];
	        this.keys = this.convertValues(source["keys"], CellValue);
	        this.changes = this.convertValues(source["changes"], CellValue);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ApplyRequest {
	    schema: string;
	    table: string;
	    rows: RowUpdate[];
	    selectColumns?: string[];
	
	    static createFrom(source: any = {}) {
	        return new ApplyRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.schema = source["schema"];
	        this.table = source["table"];
	        this.rows = this.convertValues(source["rows"], RowUpdate);
	        this.selectColumns = source["selectColumns"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class RefreshedRow {
	    rowIndex: number;
	    values: string[];
	
	    static createFrom(source: any = {}) {
	        return new RefreshedRow(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.rowIndex = source["rowIndex"];
	        this.values = source["values"];
	    }
	}
	export class ApplyResponse {
	    applied: boolean;
	    updatedRows: number;
	    durationMs: number;
	    statements?: string[];
	    refreshed?: RefreshedRow[];
	    error?: string;
	    errorRow: number;
	
	    static createFrom(source: any = {}) {
	        return new ApplyResponse(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.applied = source["applied"];
	        this.updatedRows = source["updatedRows"];
	        this.durationMs = source["durationMs"];
	        this.statements = source["statements"];
	        this.refreshed = this.convertValues(source["refreshed"], RefreshedRow);
	        this.error = source["error"];
	        this.errorRow = source["errorRow"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class ColumnEditMeta {
	    index: number;
	    resultName: string;
	    sourceColumn?: string;
	    dataType?: string;
	    nullable: boolean;
	    isKey: boolean;
	    editable: boolean;
	    readOnlyReason?: string;
	
	    static createFrom(source: any = {}) {
	        return new ColumnEditMeta(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.index = source["index"];
	        this.resultName = source["resultName"];
	        this.sourceColumn = source["sourceColumn"];
	        this.dataType = source["dataType"];
	        this.nullable = source["nullable"];
	        this.isKey = source["isKey"];
	        this.editable = source["editable"];
	        this.readOnlyReason = source["readOnlyReason"];
	    }
	}
	export class EditMeta {
	    editable: boolean;
	    reason?: string;
	    schema?: string;
	    table?: string;
	    keyKind?: string;
	    keyName?: string;
	    keyColumns?: string[];
	    keyColumnIndices?: number[];
	    missingKeyColumns?: string[];
	    columns?: ColumnEditMeta[];
	
	    static createFrom(source: any = {}) {
	        return new EditMeta(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.editable = source["editable"];
	        this.reason = source["reason"];
	        this.schema = source["schema"];
	        this.table = source["table"];
	        this.keyKind = source["keyKind"];
	        this.keyName = source["keyName"];
	        this.keyColumns = source["keyColumns"];
	        this.keyColumnIndices = source["keyColumnIndices"];
	        this.missingKeyColumns = source["missingKeyColumns"];
	        this.columns = this.convertValues(source["columns"], ColumnEditMeta);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	

}

export namespace main {
	
	export class CompareRequest {
	    types: string[];
	    options: compare.Options;
	
	    static createFrom(source: any = {}) {
	        return new CompareRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.types = source["types"];
	        this.options = this.convertValues(source["options"], compare.Options);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ExportRequest {
	    objects: db.DbObject[];
	    outDir: string;
	
	    static createFrom(source: any = {}) {
	        return new ExportRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.objects = this.convertValues(source["objects"], db.DbObject);
	        this.outDir = source["outDir"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class InsertScriptRequest {
	    schema: string;
	    table: string;
	    columns: string[];
	    types: string[];
	    rows: string[][];
	    detectTypes: boolean;
	    batchSize: number;
	    identityInsert: boolean;
	    deleteFirst: boolean;
	
	    static createFrom(source: any = {}) {
	        return new InsertScriptRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.schema = source["schema"];
	        this.table = source["table"];
	        this.columns = source["columns"];
	        this.types = source["types"];
	        this.rows = source["rows"];
	        this.detectTypes = source["detectTypes"];
	        this.batchSize = source["batchSize"];
	        this.identityInsert = source["identityInsert"];
	        this.deleteFirst = source["deleteFirst"];
	    }
	}
	export class PrintMessage {
	    kind: string;
	    text: string;
	    number: number;
	    line: number;
	    proc: string;
	
	    static createFrom(source: any = {}) {
	        return new PrintMessage(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.kind = source["kind"];
	        this.text = source["text"];
	        this.number = source["number"];
	        this.line = source["line"];
	        this.proc = source["proc"];
	    }
	}
	export class ResultSet {
	    columns: string[];
	    types: string[];
	    rows: string[][];
	    truncated: boolean;
	    editMeta?: gridedit.EditMeta;
	
	    static createFrom(source: any = {}) {
	        return new ResultSet(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.columns = source["columns"];
	        this.types = source["types"];
	        this.rows = source["rows"];
	        this.truncated = source["truncated"];
	        this.editMeta = this.convertValues(source["editMeta"], gridedit.EditMeta);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class QueryResponse {
	    sets: ResultSet[];
	    messages: PrintMessage[];
	    message: string;
	    durationMs: number;
	    rowCount: number;
	
	    static createFrom(source: any = {}) {
	        return new QueryResponse(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sets = this.convertValues(source["sets"], ResultSet);
	        this.messages = this.convertValues(source["messages"], PrintMessage);
	        this.message = source["message"];
	        this.durationMs = source["durationMs"];
	        this.rowCount = source["rowCount"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class ScriptFile {
	    id: string;
	    path: string;
	    name: string;
	    fileName: string;
	    folder: string;
	    modTime: number;
	    size: number;
	
	    static createFrom(source: any = {}) {
	        return new ScriptFile(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.path = source["path"];
	        this.name = source["name"];
	        this.fileName = source["fileName"];
	        this.folder = source["folder"];
	        this.modTime = source["modTime"];
	        this.size = source["size"];
	    }
	}
	export class SyncRef {
	    type: string;
	    schema: string;
	    parentName: string;
	    name: string;
	    status: string;
	
	    static createFrom(source: any = {}) {
	        return new SyncRef(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.type = source["type"];
	        this.schema = source["schema"];
	        this.parentName = source["parentName"];
	        this.name = source["name"];
	        this.status = source["status"];
	    }
	}
	export class SyncRequest {
	    items: SyncRef[];
	    options: compare.SyncOptions;
	
	    static createFrom(source: any = {}) {
	        return new SyncRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.items = this.convertValues(source["items"], SyncRef);
	        this.options = this.convertValues(source["options"], compare.SyncOptions);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace store {
	
	export class HistoryEntry {
	    id: string;
	    sql: string;
	    at: number;
	    durationMs: number;
	    rows: number;
	    sets: number;
	    error: string;
	    truncated: boolean;
	
	    static createFrom(source: any = {}) {
	        return new HistoryEntry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.sql = source["sql"];
	        this.at = source["at"];
	        this.durationMs = source["durationMs"];
	        this.rows = source["rows"];
	        this.sets = source["sets"];
	        this.error = source["error"];
	        this.truncated = source["truncated"];
	    }
	}
	export class HistoryPage {
	    entries: HistoryEntry[];
	    total: number;
	
	    static createFrom(source: any = {}) {
	        return new HistoryPage(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.entries = this.convertValues(source["entries"], HistoryEntry);
	        this.total = source["total"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class Tab {
	    id: string;
	    title: string;
	    sql: string;
	    savedPath?: string;
	    closedAt?: number;
	
	    static createFrom(source: any = {}) {
	        return new Tab(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.sql = source["sql"];
	        this.savedPath = source["savedPath"];
	        this.closedAt = source["closedAt"];
	    }
	}
	export class QueryState {
	    tabs: Tab[];
	    activeId: string;
	    closed: Tab[];
	    updatedAt: number;
	
	    static createFrom(source: any = {}) {
	        return new QueryState(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.tabs = this.convertValues(source["tabs"], Tab);
	        this.activeId = source["activeId"];
	        this.closed = this.convertValues(source["closed"], Tab);
	        this.updatedAt = source["updatedAt"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ScriptItem {
	    id: string;
	    path: string;
	    name: string;
	    fileName: string;
	    folder: string;
	    modTime: number;
	    size: number;
	    enabled: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ScriptItem(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.path = source["path"];
	        this.name = source["name"];
	        this.fileName = source["fileName"];
	        this.folder = source["folder"];
	        this.modTime = source["modTime"];
	        this.size = source["size"];
	        this.enabled = source["enabled"];
	    }
	}
	export class ScriptRunnerState {
	    scripts: ScriptItem[];
	    selectedId: string;
	    selectedFolderId: string;
	    rootFolderName: string;
	    sortOrder: string;
	    folderOrder: string;
	    updatedAt: number;
	
	    static createFrom(source: any = {}) {
	        return new ScriptRunnerState(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.scripts = this.convertValues(source["scripts"], ScriptItem);
	        this.selectedId = source["selectedId"];
	        this.selectedFolderId = source["selectedFolderId"];
	        this.rootFolderName = source["rootFolderName"];
	        this.sortOrder = source["sortOrder"];
	        this.folderOrder = source["folderOrder"];
	        this.updatedAt = source["updatedAt"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SessionWorkspace {
	    id: string;
	    view: string;
	    name?: string;
	    dbType: string;
	    host: string;
	    port: string;
	    dbName: string;
	    user: string;
	
	    static createFrom(source: any = {}) {
	        return new SessionWorkspace(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.view = source["view"];
	        this.name = source["name"];
	        this.dbType = source["dbType"];
	        this.host = source["host"];
	        this.port = source["port"];
	        this.dbName = source["dbName"];
	        this.user = source["user"];
	    }
	}
	export class Session {
	    activeId: string;
	    workspaces: SessionWorkspace[];
	    savedAt: number;
	
	    static createFrom(source: any = {}) {
	        return new Session(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.activeId = source["activeId"];
	        this.workspaces = this.convertValues(source["workspaces"], SessionWorkspace);
	        this.savedAt = source["savedAt"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class Settings {
	    historyEnabled: boolean;
	    retentionDays: number;
	    maxEntries: number;
	    autoRestore: boolean;
	    checkUpdates: boolean;
	    skippedVersion: string;
	    defaultRowLimit: number;
	    editorFontSize: number;
	    defaultOutDir: string;
	    includeDropHeader: boolean;
	    appTheme?: string;
	    editorTheme?: string;
	    editorFontFamily?: string;
	    editorShowIndent: boolean;
	    editorShowFolding: boolean;
	    snowEffect: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Settings(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.historyEnabled = source["historyEnabled"];
	        this.retentionDays = source["retentionDays"];
	        this.maxEntries = source["maxEntries"];
	        this.autoRestore = source["autoRestore"];
	        this.checkUpdates = source["checkUpdates"];
	        this.skippedVersion = source["skippedVersion"];
	        this.defaultRowLimit = source["defaultRowLimit"];
	        this.editorFontSize = source["editorFontSize"];
	        this.defaultOutDir = source["defaultOutDir"];
	        this.includeDropHeader = source["includeDropHeader"];
	        this.appTheme = source["appTheme"];
	        this.editorTheme = source["editorTheme"];
	        this.editorFontFamily = source["editorFontFamily"];
	        this.editorShowIndent = source["editorShowIndent"];
	        this.editorShowFolding = source["editorShowFolding"];
	        this.snowEffect = source["snowEffect"];
	    }
	}

}

export namespace trace {
	
	export class Options {
	    minDurationMs: number;
	    includeOwn: boolean;
	    login: string;
	    host: string;
	    hostPid: number;
	    app: string;
	
	    static createFrom(source: any = {}) {
	        return new Options(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.minDurationMs = source["minDurationMs"];
	        this.includeOwn = source["includeOwn"];
	        this.login = source["login"];
	        this.host = source["host"];
	        this.hostPid = source["hostPid"];
	        this.app = source["app"];
	    }
	}

}

export namespace update {
	
	export class Info {
	    available: boolean;
	    current: string;
	    latest: string;
	    tag: string;
	    name: string;
	    notes: string;
	    pageUrl: string;
	    publishedAt: string;
	    assetName: string;
	    assetUrl: string;
	    assetSize: number;
	    sumsUrl: string;
	    canAutoInstall: boolean;
	    reason: string;
	
	    static createFrom(source: any = {}) {
	        return new Info(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.available = source["available"];
	        this.current = source["current"];
	        this.latest = source["latest"];
	        this.tag = source["tag"];
	        this.name = source["name"];
	        this.notes = source["notes"];
	        this.pageUrl = source["pageUrl"];
	        this.publishedAt = source["publishedAt"];
	        this.assetName = source["assetName"];
	        this.assetUrl = source["assetUrl"];
	        this.assetSize = source["assetSize"];
	        this.sumsUrl = source["sumsUrl"];
	        this.canAutoInstall = source["canAutoInstall"];
	        this.reason = source["reason"];
	    }
	}

}

