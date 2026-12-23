import gzip

with open(r'd:\Projects\mri-platform\scratch\app-config.js', 'rb') as f_in:
    data = f_in.read()

with gzip.open(r'd:\Projects\mri-platform\scratch\app-config.js.gz', 'wb', compresslevel=9) as f_out:
    f_out.write(data)

print("Successfully gzipped app-config.js")
