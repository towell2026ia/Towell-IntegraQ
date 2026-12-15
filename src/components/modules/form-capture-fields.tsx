import type { AppFormField, AppFormValue } from "@/lib/form-data";

export function CaptureFields({fields,values,setValue,errors,guest=false}: {
  fields: AppFormField[]; values: Record<string,AppFormValue>;
  setValue: (id:string,value:AppFormValue)=>void; errors?:Record<string,string>; guest?:boolean;
}) {
  return fields.map((field,index) => {
    const value = Object.hasOwn(values,field.id) ? values[field.id] : "";
    const error = errors && Object.hasOwn(errors,field.id) ? errors[field.id] : undefined;
    const props = { required:field.required, value,
      "aria-invalid":error ? true : undefined, "aria-describedby":error ? "error-"+index : undefined };
    return <label key={field.id}><span>{field.label}{guest && field.unit && " ("+field.unit+")"}{field.required ? " *" : ""}</span>
      {field.type==="select" ? <select {...props} onChange={e=>setValue(field.id,e.target.value)}>
        <option value="">Seleccionar</option>{field.options?.map(option=><option key={option}>{option}</option>)}</select>
        : field.type==="textarea" ? <textarea {...props} onChange={e=>setValue(field.id,e.target.value)} />
        : <input {...props} type={field.type} step={field.type==="number" ? "any" : undefined}
          onChange={e=>setValue(field.id,field.type==="number" && e.target.value ? Number(e.target.value) : e.target.value)} />}
      {error && <small id={"error-"+index} role="alert">{error}</small>}
    </label>;
  });
}
