"use client";

import React, { useState, useEffect } from "react";
import { Autocomplete, TextField, CircularProgress, MenuItem, Paper } from "@mui/material";
import { useDebouncedCallback } from "use-debounce";
import type { CustomAutocompleteProps } from "@/components/customFields/type";

export type { CustomAutocompleteProps };

const CustomAutocompleteSearchField = ({ field, handleChange, initialOption }: CustomAutocompleteProps) => {
  const [inputValue, setInputValue] = useState<string>(field.value ?? "");
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<any[]>(initialOption ? [initialOption] : []);
  const [selectedOption, setSelectedOption] = useState<any>(initialOption || null);

  const fetchOptions = useDebouncedCallback(async (query: string) => {
    if (!query) return;

    setLoading(true);
    try {
      const separator = field.url.includes("?") ? "&" : "?";
      const response = await fetch(`${field.url}${separator}search=${encodeURIComponent(query)}`);
      const data = await response.json();
      setOptions(data.responseObject || []);
    } catch (error) {
      console.error("Error fetching data:", error);
    }
    setLoading(false);
  }, 800);

  useEffect(() => {
    if (inputValue === "") {
      setOptions(initialOption ? [initialOption] : []);
    } else {
      fetchOptions(inputValue);
    }
  }, [inputValue, fetchOptions, initialOption]);

  useEffect(() => {
    if (initialOption) {
      setSelectedOption(initialOption);
    }
  }, [initialOption]);

  return (
    <Autocomplete
      freeSolo
      options={options}
      filterOptions={(x) => x}
      getOptionLabel={(option) =>
        typeof option === "string" ? option : option?.label ?? ""
      }
      inputValue={inputValue}
      onInputChange={(_, option) => setInputValue(option)}
      onChange={(event, option) => {
        setSelectedOption(option);
        handleChange(event, option);
      }}
      value={selectedOption}
      loading={loading}
      renderInput={(params) => (
        <TextField
          {...params}
          label={field.label}
          variant="outlined"
          fullWidth
          InputProps={{
            ...params.InputProps,
            endAdornment: (
              <>
                {loading && <CircularProgress color="inherit" size={20} />}
                {params.InputProps.endAdornment}
              </>
            ),
          }}
        />
      )}
      renderOption={(props, option) => (
        <MenuItem {...props} key={option.id}>
          {option.label}
        </MenuItem>
      )}
      PaperComponent={(props) => <Paper {...props} elevation={3} />}
    />
  );
};

export default CustomAutocompleteSearchField;
