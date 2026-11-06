import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";

dayjs.extend(utc);

// dayjs + utc plugin replaces the former moment usage:
//   moment.utc(x).local().format(f)  ===  dayjs(x).utc().local().format(f)
// Format tokens used by callers (YYYY-MM-DD HH:mm, DD/MM/YYYY, h:mm A)
// are identical between moment and dayjs.
export default dayjs;
